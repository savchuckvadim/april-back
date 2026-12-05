import { Injectable, Logger } from '@nestjs/common';
import {
    IssuedInvoice,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { OnecPaymentRepository } from '../repositories/onec-payment.repository';
import {
    ONEC_MATCH_TYPE,
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecMatchType,
    OnecPaymentRecord,
    OnecPaymentResult,
} from '../type/onec-payment.type';
import { extractInvoiceNumbers } from '../lib/extract-invoice-numbers';
import { OnecInvoicePaymentPublisher } from './onec-invoice-payment-publisher.service';

/** Найденные счета и способ, которым их нашли. */
interface FoundInvoices {
    readonly invoices: readonly IssuedInvoice[];
    readonly matchType: OnecMatchType | null;
}

const NOT_FOUND: FoundInvoices = { invoices: [], matchType: null };

/** Итог операции и счета, о которых нужно сообщить потоку продаж. */
interface PaymentOutcome {
    readonly result: OnecPaymentResult;
    readonly invoices: readonly IssuedInvoice[];
}

const UNMATCHED: PaymentOutcome = {
    result: {
        state: ONEC_PAYMENT_STATE.unmatched,
        matchType: null,
        invoiceId: null,
        error: null,
    },
    invoices: [],
};

/**
 * Обработка оплаты из 1С (воркер очереди `onec-payments`): найти счёт в
 * журнале выданных счетов и отметить оплату или снять её.
 *
 * Поиск: номер из счетов 1С и из назначения платежа (сужается ИНН нашей
 * организации), затем ИНН клиента и сумма среди неоплаченных счетов. Подошёл
 * ровно один — найден; иначе оплата «нераспознана», её разберут в админке.
 *
 * Отметку в сделке (стадия, поля, история, KPI, лента, сообщение менеджеру)
 * делает поток продаж event-sales по событию от
 * {@link OnecInvoicePaymentPublisher}.
 */
@Injectable()
export class OnecPaymentMatchService {
    private readonly logger = new Logger(OnecPaymentMatchService.name);

    constructor(
        private readonly payments: OnecPaymentRepository,
        private readonly invoices: KonstructorInvoiceService,
        private readonly publisher: OnecInvoicePaymentPublisher,
    ) {}

    /**
     * Обработать операцию: найти счёт, отметить в журнале, записать итог и
     * поставить событие в поток продаж. Сбой пишется в строку операции
     * (state 'failed', причина в `error`) и пробрасывается: очередь повторит
     * задание. Найденный счёт при этом в строке сохраняется, и повтор берёт
     * его же, а не ищет заново (по ИНН и сумме оплаченный счёт уже не найти).
     */
    async process(id: string): Promise<OnecPaymentRecord | null> {
        const record = await this.payments.findById(id);
        if (!record) {
            this.logger.warn(`Оплата 1С ${id} не найдена: строки операции нет`);
            return null;
        }

        let outcome: PaymentOutcome | null = null;
        try {
            outcome =
                record.status === ONEC_PAYMENT_STATUS.cancelled
                    ? await this.cancel(record)
                    : await this.pay(record);
            await this.payments.saveResult(id, outcome.result);
            for (const invoice of outcome.invoices) {
                await this.publisher.publish(record, invoice, record.status);
            }
            this.logger.log(
                `Оплата 1С ${record.paymentId} (${record.status}): ${outcome.result.state}${outcome.result.matchType ? `, ${outcome.result.matchType}` : ''}`,
            );
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            await this.payments.saveResult(id, {
                state: ONEC_PAYMENT_STATE.failed,
                matchType: outcome?.result.matchType ?? record.matchType,
                invoiceId: outcome?.result.invoiceId ?? record.invoiceId,
                error: message,
            });
            throw error;
        }
        return this.payments.findById(id);
    }

    private async pay(record: OnecPaymentRecord): Promise<PaymentOutcome> {
        const found = record.invoiceId
            ? await this.reuseFound(record)
            : await this.findInvoices(record);
        if (!found.invoices.length) {
            return UNMATCHED;
        }

        const paidAt = record.paymentDate ?? new Date();
        const marked: IssuedInvoice[] = [];
        for (const invoice of found.invoices) {
            const updated = await this.invoices.markPaid(
                invoice.id,
                paidAt,
                this.paidSumOf(invoice, record, found.invoices.length),
            );
            if (updated) {
                marked.push(updated);
            }
        }
        return {
            result: {
                state: ONEC_PAYMENT_STATE.matched,
                matchType: found.matchType,
                invoiceId: found.invoices[0].id,
                error: null,
            },
            invoices: marked,
        };
    }

    /**
     * Отмена поступления: снять отметку с тех счетов, которые закрыла оплата
     * того же платежа 1С. Оплаты не было или её не нашли — снимать нечего.
     */
    private async cancel(record: OnecPaymentRecord): Promise<PaymentOutcome> {
        const paid = await this.payments.findMatchedPayment(
            record.portalId,
            record.paymentId,
        );
        if (!paid?.invoiceId) {
            return UNMATCHED;
        }

        const ids = new Set<string>([paid.invoiceId]);
        if (paid.matchType === ONEC_MATCH_TYPE.number) {
            const byNumber = await this.findByNumbers(paid);
            byNumber.forEach(invoice => ids.add(invoice.id));
        }
        const unmarked: IssuedInvoice[] = [];
        for (const invoiceId of ids) {
            const updated = await this.invoices.markUnpaid(invoiceId);
            if (updated) {
                unmarked.push(updated);
            }
        }
        return {
            result: {
                state: ONEC_PAYMENT_STATE.matched,
                matchType: paid.matchType,
                invoiceId: paid.invoiceId,
                error: null,
            },
            invoices: unmarked,
        };
    }

    /** Повтор упавшей операции: счета, которые она уже нашла. */
    private async reuseFound(
        record: OnecPaymentRecord,
    ): Promise<FoundInvoices> {
        const found = new Map<string, IssuedInvoice>();
        const first = record.invoiceId
            ? await this.invoices.findById(record.invoiceId)
            : null;
        if (first) {
            found.set(first.id, first);
        }
        if (record.matchType === ONEC_MATCH_TYPE.number) {
            const byNumber = await this.findByNumbers(record);
            byNumber.forEach(invoice => found.set(invoice.id, invoice));
        }
        return { invoices: [...found.values()], matchType: record.matchType };
    }

    private async findInvoices(
        record: OnecPaymentRecord,
    ): Promise<FoundInvoices> {
        const byNumber = await this.findByNumbers(record);
        if (byNumber.length) {
            return { invoices: byNumber, matchType: ONEC_MATCH_TYPE.number };
        }

        if (!record.inn) {
            return NOT_FOUND;
        }
        const candidates = await this.invoices.findCandidatesByInnAndSum(
            record.portalId,
            record.inn,
            record.sum,
        );
        // несколько неоплаченных счетов на ту же сумму — гадать нельзя
        return candidates.length === 1
            ? { invoices: candidates, matchType: ONEC_MATCH_TYPE.innSum }
            : NOT_FOUND;
    }

    /**
     * Счета по номерам оплаты. Сначала с ИНН нашей организации (у разных
     * поставщиков номера считаются отдельно), без совпадений — по номеру на
     * портале. Номер, под который подошло несколько счетов, пропускается.
     */
    private async findByNumbers(
        record: OnecPaymentRecord,
    ): Promise<IssuedInvoice[]> {
        const found = new Map<string, IssuedInvoice>();
        const numbers = extractInvoiceNumbers({
            invoices: record.invoices,
            purpose: record.purpose,
        });
        for (const number of numbers) {
            let candidates = record.orgInn
                ? await this.invoices.findByNumber(
                      record.portalId,
                      number,
                      record.orgInn,
                  )
                : [];
            if (!candidates.length) {
                candidates = await this.invoices.findByNumber(
                    record.portalId,
                    number,
                );
            }
            if (candidates.length === 1) {
                found.set(candidates[0].id, candidates[0]);
            }
        }
        return [...found.values()];
    }

    /**
     * Сколько оплачено по счёту: один счёт — вся сумма поступления; несколько —
     * сумма этого счёта из 1С, без неё — сумма счёта из журнала.
     */
    private paidSumOf(
        invoice: IssuedInvoice,
        record: OnecPaymentRecord,
        count: number,
    ): number {
        if (count === 1) {
            return record.sum;
        }
        const fromOnec = record.invoices.find(
            ref => ref.number === invoice.number,
        )?.sum;
        return typeof fromOnec === 'number' ? fromOnec : invoice.sum;
    }
}
