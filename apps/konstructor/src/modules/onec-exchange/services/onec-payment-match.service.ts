import {
    BadRequestException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import {
    INVOICE_STATUS,
    InvoiceAllocationInput,
    InvoiceCancelledError,
    InvoicePaymentChange,
    IssuedInvoice,
    KonstructorInvoiceService,
    normalizeInvoiceNumber,
    type IssuedNumberMatch,
    roundMoney,
    sameMoney,
} from '@app/konstructor/modules/konstructor-invoice';
import { OnecPaymentRepository } from '../repositories/onec-payment.repository';
import {
    ONEC_MATCH_TYPE,
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecPaymentRecord,
    OnecPaymentResult,
} from '../type/onec-payment.type';
import { buildPaymentRefs, PaymentRef } from '../lib/payment-refs';
import { extractInvoiceNumberCandidates } from '../lib/extract-invoice-numbers';
import {
    chooseInvoiceVersion,
    VersionChoice,
} from '../lib/choose-invoice-version';
import { describeOnecRecord, onecTelegram } from '../lib/onec-trace';
import { OnecInvoicePaymentPublisher } from './onec-invoice-payment-publisher.service';

/** Итог обработки операции: что записать, какие счета изменились, о чём спорить. */
interface PaymentOutcome {
    readonly result: OnecPaymentResult;
    readonly changes: readonly InvoicePaymentChange[];
    /** Спорная оплата: подходящие версии и почему не выбрали сами. */
    readonly dispute: {
        readonly candidates: readonly IssuedInvoice[];
        readonly reason: string;
    } | null;
}

/** Ссылки платежа и все написания их номеров в журнале. */
export interface ResolvedPaymentRefs {
    readonly refs: PaymentRef[];
    /** Нормализованный номер → как он записан в журнале (все написания). */
    readonly spellings: ReadonlyMap<string, readonly string[]>;
}

/** Доля ручной привязки из админки: счёт и сумма (без суммы — вся сумма платежа). */
export interface ManualAllocation {
    readonly invoiceId: string;
    readonly sum?: number | null;
}

const unmatched = (
    changes: readonly InvoicePaymentChange[],
    dispute: PaymentOutcome['dispute'] = null,
): PaymentOutcome => ({
    result: {
        state: ONEC_PAYMENT_STATE.unmatched,
        matchType: null,
        invoiceId: null,
        error: null,
    },
    changes,
    dispute,
});

const isMatch = (
    choice: VersionChoice,
): choice is Extract<VersionChoice, { kind: 'match' }> =>
    choice.kind === 'match';

/** Счёт после операции одной строкой: версия, статус, сколько оплачено. */
const describeChange = (change: InvoicePaymentChange): string => {
    const invoice = change.after;
    return `№ ${invoice.number} v${invoice.version} (сделка ${invoice.dealId}): ${change.before.status} → ${invoice.status}, оплачено ${invoice.paidSum ?? 0} из ${invoice.sum}${change.allocated ? `, +${change.allocated}` : ''}${change.released ? `, снято ${change.released}` : ''}`;
};

/** Доли одного счёта сливаются: несколько строк расшифровки 1С на один счёт. */
const mergeAllocations = (
    entries: readonly InvoiceAllocationInput[],
): InvoiceAllocationInput[] => {
    const merged = new Map<string, InvoiceAllocationInput>();
    for (const entry of entries) {
        const previous = merged.get(entry.invoiceId);
        merged.set(
            entry.invoiceId,
            previous
                ? { ...previous, sum: roundMoney(previous.sum + entry.sum) }
                : entry,
        );
    }
    return [...merged.values()];
};

/**
 * Обработка оплаты из 1С (воркер очереди `onec-payments`): разложить платёж
 * по счетам журнала.
 *
 * Оплата:
 * 1. Прежние доли этого платежа (перепроведение, исправленный документ)
 *    снимаются, платёж раскладывается заново.
 * 2. Ссылки на счета — из расшифровки 1С (`invoices[]`: номер и сумма), без
 *    неё — номера из назначения платежа (за «№», «сч.», «счёт…», затем
 *    прочие номероподобные токены). Номером считается только номер
 *    выданного счёта: кандидаты сверяются с журналом одним запросом
 *    (`paymentRefs`).
 * 3. По каждой ссылке кандидаты — все версии номера (сужаются по ИНН нашей
 *    организации и ИНН клиента), версию выбирает `chooseInvoiceVersion`:
 *    совпадение суммы с остатком, дата счёта, единственная версия
 *    (частичная оплата или переплата).
 * 4. Номеров нет — ИНН клиента и сумма среди неоплаченных, ровно один.
 * 5. Хоть одна ссылка спорная — операция `unmatched` без долей, в сделку
 *    уходит «спорная оплата» с кандидатами, привязка — в админке.
 *
 * Отмена снимает все доли платежа. Частичные оплаты копятся: статус счёта
 * считает журнал по активным долям. Отметку в сделке делает поток продаж
 * event-sales по событиям от {@link OnecInvoicePaymentPublisher}.
 */
@Injectable()
export class OnecPaymentMatchService {
    private readonly logger = new Logger('1С: обмен');

    constructor(
        private readonly payments: OnecPaymentRepository,
        private readonly invoices: KonstructorInvoiceService,
        private readonly publisher: OnecInvoicePaymentPublisher,
    ) {}

    /**
     * Обработать операцию и поставить события в поток продаж. Сбой пишется в
     * строку операции (state 'failed', причина в `error`) и пробрасывается:
     * очередь повторит задание. Доли пишутся одной транзакцией, поэтому
     * повтор начнёт с того же состояния журнала.
     */
    async process(
        id: string,
        domain: string | null = null,
    ): Promise<OnecPaymentRecord | null> {
        const record = await this.payments.findById(id);
        if (!record) {
            this.logger.warn(
                `Оплата 1С ${id} не найдена: строки операции нет`,
                onecTelegram(null),
            );
            return null;
        }

        // шаги поиска: почему счёт нашёлся или нет — в журнал обработки
        const trail: string[] = [];
        try {
            const outcome =
                record.status === ONEC_PAYMENT_STATUS.cancelled
                    ? await this.cancel(record, trail)
                    : await this.pay(record, trail);
            await this.payments.saveResult(id, outcome.result);
            const published = await this.publisher.publishChanges(
                record,
                outcome.changes,
            );
            if (outcome.dispute) {
                await this.publisher.publishUnmatched(
                    record,
                    outcome.dispute.candidates,
                    outcome.dispute.reason,
                    domain,
                );
            }
            this.logger.log(
                `${domain ?? '?'}: оплата 1С, операция ${id}: ${outcome.result.state}${outcome.result.matchType ? ` по ${outcome.result.matchType}` : ''}` +
                    `\n${describeOnecRecord(record)}` +
                    `\nпоиск: ${trail.length ? trail.join('; ') : '—'}` +
                    `\nсчета: ${outcome.changes.length ? outcome.changes.map(describeChange).join('; ') : 'без изменений'}` +
                    `\nсобытий в поток продаж: ${published}${outcome.dispute ? ', плюс «спорная оплата»' : ''}`,
                onecTelegram(domain),
            );
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.error(
                `${domain ?? '?'}: оплата 1С, операция ${id}: сбой обработки — ${message}` +
                    `\n${describeOnecRecord(record)}` +
                    `\nпоиск: ${trail.length ? trail.join('; ') : '—'}`,
                onecTelegram(domain),
            );
            await this.payments.saveResult(id, {
                state: ONEC_PAYMENT_STATE.failed,
                matchType: record.matchType,
                invoiceId: record.invoiceId,
                error: message,
            });
            throw error;
        }
        return this.payments.findById(id);
    }

    private async pay(
        record: OnecPaymentRecord,
        trail: string[],
    ): Promise<PaymentOutcome> {
        const prior = await this.invoices.findActiveAllocationsByPayment(
            record.portalId,
            record.paymentId,
        );
        const priorByInvoice = new Map<string, number>();
        for (const allocation of prior) {
            priorByInvoice.set(
                allocation.invoiceId,
                roundMoney(
                    (priorByInvoice.get(allocation.invoiceId) ?? 0) +
                        allocation.sum,
                ),
            );
        }
        if (prior.length) {
            trail.push(
                `у платежа уже были доли (${prior.map(allocation => `${allocation.sum} на ${allocation.invoiceId}`).join(', ')}) — снимаются и раскладываются заново`,
            );
        }
        // остаток версии без долей этого же платежа: их разложим заново
        const remainingOf = (invoice: IssuedInvoice): number =>
            roundMoney(
                invoice.sum -
                    ((invoice.paidSum ?? 0) -
                        (priorByInvoice.get(invoice.id) ?? 0)),
            );

        const [{ refs, spellings }] = await this.resolveRefs([record], trail);
        if (!refs.length) {
            trail.push(
                'номеров выданных счетов нет ни в расшифровке 1С, ни в назначении платежа',
            );
            return this.payByInnSum(
                record,
                trail,
                remainingOf,
                prior.length > 0,
            );
        }

        const choices: VersionChoice[] = [];
        for (const ref of refs) {
            const { list, otherPayer } = await this.candidatesFor(
                record,
                ref,
                spellings,
                trail,
            );
            const found = chooseInvoiceVersion(ref, list, remainingOf);
            // счёт выставлен другому клиенту: оплата третьим лицом — к человеку
            const choice: VersionChoice =
                found.kind === 'none' && otherPayer.length
                    ? {
                          kind: 'ambiguous',
                          candidates: otherPayer,
                          note: `№ ${ref.number}: счёт выставлен клиенту с другим ИНН, оплатил ${record.inn} — разбор вручную`,
                      }
                    : found;
            trail.push(choice.note);
            choices.push(choice);
        }

        const disputed = choices.filter(choice => !isMatch(choice));
        if (disputed.length) {
            const candidates = disputed.flatMap(choice =>
                choice.kind === 'ambiguous' ? choice.candidates : [],
            );
            return unmatched(
                await this.releasePrior(record, prior.length > 0),
                {
                    candidates,
                    reason: disputed.map(choice => choice.note).join('; '),
                },
            );
        }

        const matched = choices.filter(isMatch);
        // сумм по счетам не было (несколько номеров в назначении): раскладка должна сойтись
        if (refs.some(ref => ref.sum === null)) {
            const total = roundMoney(
                matched.reduce((acc, choice) => acc + choice.sum, 0),
            );
            if (!sameMoney(total, record.sum)) {
                const reason = `сумма платежа ${record.sum} не раскладывается по счетам из назначения (остатки ${total})`;
                trail.push(reason);
                return unmatched(
                    await this.releasePrior(record, prior.length > 0),
                    {
                        candidates: matched.map(choice => choice.invoice),
                        reason,
                    },
                );
            }
        }
        for (const choice of matched) {
            if (choice.overpaid > 0) {
                trail.push(
                    `⚠ переплата ${choice.overpaid} по № ${choice.invoice.number} v${choice.invoice.version}`,
                );
            }
        }

        const allocated = await this.allocateOrDispute(
            record,
            prior.length > 0,
            trail,
            mergeAllocations(
                matched.map(choice =>
                    this.allocationOf(record, choice.invoice.id, choice.sum),
                ),
            ),
            matched.map(choice => choice.invoice),
        );
        if ('outcome' in allocated) {
            return allocated.outcome;
        }
        const changes = allocated.changes;
        return {
            result: {
                state: ONEC_PAYMENT_STATE.matched,
                matchType: ONEC_MATCH_TYPE.number,
                invoiceId: matched[0].invoice.id,
                error: null,
            },
            changes,
            dispute: null,
        };
    }

    /** Без номера: неоплаченный счёт клиента с остатком, равным сумме, ровно один. */
    private async payByInnSum(
        record: OnecPaymentRecord,
        trail: string[],
        remainingOf: (invoice: IssuedInvoice) => number,
        hadPrior: boolean,
    ): Promise<PaymentOutcome> {
        if (!record.inn) {
            trail.push('ИНН плательщика нет — по ИНН и сумме не искали');
            return unmatched(await this.releasePrior(record, hadPrior));
        }
        const open = await this.invoices.findOpenByClientInn(
            record.portalId,
            record.inn,
        );
        const exact = open.filter(invoice =>
            sameMoney(remainingOf(invoice), record.sum),
        );
        trail.push(
            `ИНН ${record.inn}: открытых счетов ${open.length}, с остатком ${record.sum} — ${exact.length}${exact.length > 1 ? ' (гадать нельзя)' : ''}`,
        );
        if (exact.length !== 1) {
            return unmatched(
                await this.releasePrior(record, hadPrior),
                exact.length > 1
                    ? {
                          candidates: exact,
                          reason: `номера нет, по ИНН ${record.inn} и сумме ${record.sum} подходит счетов: ${exact.length}`,
                      }
                    : null,
            );
        }
        const allocated = await this.allocateOrDispute(
            record,
            hadPrior,
            trail,
            [this.allocationOf(record, exact[0].id, record.sum)],
            exact,
        );
        if ('outcome' in allocated) {
            return allocated.outcome;
        }
        const changes = allocated.changes;
        return {
            result: {
                state: ONEC_PAYMENT_STATE.matched,
                matchType: ONEC_MATCH_TYPE.innSum,
                invoiceId: exact[0].id,
                error: null,
            },
            changes,
            dispute: null,
        };
    }

    /**
     * Отмена поступления: снять все доли этого платежа 1С. Долей нет (оплату
     * не распознали или уже сняли) — снимать нечего.
     */
    private async cancel(
        record: OnecPaymentRecord,
        trail: string[],
    ): Promise<PaymentOutcome> {
        const changes = await this.invoices.reallocate(
            { paymentId: record.paymentId },
            [],
        );
        if (!changes.length) {
            trail.push(
                'отмена: активных долей у платежа нет (оплату не распознали или уже сняли) — снимать нечего',
            );
            return unmatched([]);
        }
        const paid = await this.payments.findMatchedPayment(
            record.portalId,
            record.paymentId,
        );
        trail.push(
            `отмена: сняты доли платежа с ${changes.length} счетов${paid ? ` (оплата операции ${paid.id})` : ''}`,
        );
        return {
            result: {
                state: ONEC_PAYMENT_STATE.matched,
                matchType: paid?.matchType ?? null,
                invoiceId: changes[0].after.id,
                error: null,
            },
            changes,
            dispute: null,
        };
    }

    /**
     * Ручная привязка из админки: доли платежа заменяются указанными, операция
     * получает `resolved` и способ `manual`. Без суммы у единственного счёта —
     * вся сумма платежа.
     */
    async resolveManually(
        operationId: string,
        allocations: readonly ManualAllocation[],
        domain: string | null,
    ): Promise<OnecPaymentRecord | null> {
        const record = await this.requireRecord(operationId);
        if (record.status === ONEC_PAYMENT_STATUS.cancelled) {
            throw new BadRequestException(
                'Это отмена поступления: привязывать её к счёту нечего',
            );
        }
        if (!allocations.length) {
            throw new BadRequestException('Укажите хотя бы один счёт');
        }
        if (
            allocations.length > 1 &&
            allocations.some(entry => entry.sum == null)
        ) {
            throw new BadRequestException(
                'При нескольких счетах у каждого нужна сумма',
            );
        }
        const entries: InvoiceAllocationInput[] = [];
        for (const entry of allocations) {
            const invoice = await this.invoices.findById(entry.invoiceId);
            if (!invoice || invoice.portalId !== record.portalId) {
                throw new BadRequestException(
                    `Счёт ${entry.invoiceId} не найден на портале операции`,
                );
            }
            if (invoice.status === INVOICE_STATUS.cancelled) {
                throw new BadRequestException(
                    `Счёт № ${invoice.number} v${invoice.version} отменён`,
                );
            }
            entries.push(
                this.allocationOf(record, invoice.id, entry.sum ?? record.sum),
            );
        }
        let changes: InvoicePaymentChange[];
        try {
            changes = await this.invoices.reallocate(
                { paymentId: record.paymentId },
                mergeAllocations(entries),
            );
        } catch (error) {
            if (error instanceof InvoiceCancelledError) {
                throw new BadRequestException(
                    'Один из счетов только что аннулирован: оплату на него положить нельзя',
                );
            }
            throw error;
        }
        return this.finishManual(
            record,
            {
                state: ONEC_PAYMENT_STATE.resolved,
                matchType: ONEC_MATCH_TYPE.manual,
                invoiceId: entries[0].invoiceId,
                error: null,
            },
            changes,
            domain,
            'привязана вручную',
        );
    }

    /** Ручная отвязка из админки: доли платежа сняты, операция снова спорная. */
    async releaseManually(
        operationId: string,
        domain: string | null,
    ): Promise<OnecPaymentRecord | null> {
        const record = await this.requireRecord(operationId);
        const changes = await this.invoices.reallocate(
            { paymentId: record.paymentId },
            [],
        );
        return this.finishManual(
            record,
            {
                state: ONEC_PAYMENT_STATE.unmatched,
                matchType: null,
                invoiceId: null,
                error: null,
            },
            changes,
            domain,
            'отвязана вручную',
        );
    }

    private async finishManual(
        record: OnecPaymentRecord,
        result: OnecPaymentResult,
        changes: readonly InvoicePaymentChange[],
        domain: string | null,
        action: string,
    ): Promise<OnecPaymentRecord | null> {
        await this.payments.saveResult(record.id, result);
        const published = await this.publisher.publishChanges(record, changes);
        this.logger.log(
            `${domain ?? '?'}: оплата 1С, операция ${record.id} ${action} в админке: ${result.state}` +
                `\n${describeOnecRecord(record)}` +
                `\nсчета: ${changes.length ? changes.map(describeChange).join('; ') : 'без изменений'}` +
                `\nсобытий в поток продаж: ${published}`,
            onecTelegram(domain),
        );
        return this.payments.findById(record.id);
    }

    private async requireRecord(
        operationId: string,
    ): Promise<OnecPaymentRecord> {
        const record = await this.payments.findById(operationId);
        if (!record) {
            throw new NotFoundException(`Операция ${operationId} не найдена`);
        }
        return record;
    }

    /**
     * Раскладка оплаты. Счёт могли аннулировать между выбором и записью доли:
     * репозиторий под замком строки видит это и откатывает раскладку
     * (`InvoiceCancelledError`). Тогда оплата спорная: прежние доли платежа
     * снимаются, новых нет, причина уходит в разбор админки.
     */
    private async allocateOrDispute(
        record: OnecPaymentRecord,
        hadPrior: boolean,
        trail: string[],
        allocations: readonly InvoiceAllocationInput[],
        candidates: readonly IssuedInvoice[],
    ): Promise<
        | { readonly changes: InvoicePaymentChange[] }
        | { readonly outcome: PaymentOutcome }
    > {
        try {
            return {
                changes: await this.invoices.reallocate(
                    { paymentId: record.paymentId },
                    allocations,
                ),
            };
        } catch (error) {
            if (!(error instanceof InvoiceCancelledError)) {
                throw error;
            }
            const reason =
                'счёт аннулирован между выбором и записью оплаты: оплата отправлена на разбор';
            trail.push(reason);
            return {
                outcome: unmatched(await this.releasePrior(record, hadPrior), {
                    candidates,
                    reason,
                }),
            };
        }
    }

    /** Платёж стал спорным: прежние доли снимаются, иначе остались бы на старом счёте. */
    private async releasePrior(
        record: OnecPaymentRecord,
        hadPrior: boolean,
    ): Promise<InvoicePaymentChange[]> {
        return hadPrior
            ? this.invoices.reallocate({ paymentId: record.paymentId }, [])
            : [];
    }

    /**
     * Ссылки платежей на счета журнала. Номера-кандидаты из расшифровки 1С и
     * назначения сверяются с журналом одним запросом на портал (для страницы
     * админки — на все её платежи): номером счёта считается номер выданного
     * неаннулированного счёта, с любым ИНН клиента (оплата третьим лицом
     * разбирается дальше, итог — спор). Сначала счета нашей
     * организации-получателя (`orgInn`), весь портал — запасной уровень.
     * Остальные кандидаты пропускаются и идут в журнал обработки (`trail`).
     *
     * У каждой ссылки — все написания её номера в журнале (`spellings`).
     */
    async resolveRefs(
        records: readonly OnecPaymentRecord[],
        trail?: string[],
    ): Promise<ResolvedPaymentRefs[]> {
        const candidatesOf = records.map(record =>
            extractInvoiceNumberCandidates(record),
        );
        const byPortal = new Map<number, string[]>();
        records.forEach((record, index) => {
            const numbers = byPortal.get(record.portalId) ?? [];
            numbers.push(...candidatesOf[index].map(c => c.number));
            byPortal.set(record.portalId, numbers);
        });
        const issuedByPortal = new Map<number, IssuedNumberMatch[]>();
        for (const [portalId, numbers] of byPortal) {
            issuedByPortal.set(
                portalId,
                numbers.length
                    ? await this.invoices.matchIssuedNumbers(portalId, numbers)
                    : [],
            );
        }
        return records.map((record, index) => {
            const issued = issuedByPortal.get(record.portalId) ?? [];
            const keys = new Set(issued.map(match => match.key));
            const skipped = candidatesOf[index].filter(
                candidate =>
                    !keys.has(normalizeInvoiceNumber(candidate.number)),
            );
            if (trail && skipped.length) {
                trail.push(
                    `нет среди выданных счетов (или аннулированы), пропущены: ${skipped.map(candidate => candidate.number).join(', ')}`,
                );
            }
            const spellings = new Map<string, string[]>();
            for (const match of issued) {
                const list = spellings.get(match.key) ?? [];
                if (!list.includes(match.number)) {
                    list.push(match.number);
                }
                spellings.set(match.key, list);
            }
            return {
                refs: buildPaymentRefs(record, issued, candidatesOf[index]),
                spellings,
            };
        });
    }

    /** Ссылки одного платежа (`resolveRefs`). */
    async paymentRefs(
        record: OnecPaymentRecord,
        trail?: string[],
    ): Promise<PaymentRef[]> {
        const [resolved] = await this.resolveRefs([record], trail);
        return resolved.refs;
    }

    /**
     * Версии номера для ссылки (все его написания в журнале): сначала у
     * нашей организации (`orgInn`), без совпадений — по порталу.
     * Отменённые счета не берутся. Версии с другим непустым ИНН клиента
     * отделяются (`otherPayer`): платил не тот клиент, кому выставлен счёт.
     */
    private async candidatesFor(
        record: OnecPaymentRecord,
        ref: PaymentRef,
        spellings: ReadonlyMap<string, readonly string[]>,
        trail: string[],
    ): Promise<{ list: IssuedInvoice[]; otherPayer: IssuedInvoice[] }> {
        const numbers = spellings.get(normalizeInvoiceNumber(ref.number)) ?? [
            ref.number,
        ];
        let list = record.orgInn
            ? await this.invoices.findByNumbers(
                  record.portalId,
                  numbers,
                  record.orgInn,
              )
            : [];
        if (record.orgInn && !list.length) {
            trail.push(
                `№ ${ref.number}: у организации ${record.orgInn} нет, ищем по порталу`,
            );
        }
        if (!list.length) {
            list = await this.invoices.findByNumbers(record.portalId, numbers);
        }
        list = list.filter(
            invoice => invoice.status !== INVOICE_STATUS.cancelled,
        );
        if (!record.inn) {
            return { list, otherPayer: [] };
        }
        const otherPayer = list.filter(
            invoice => invoice.clientInn && invoice.clientInn !== record.inn,
        );
        if (otherPayer.length) {
            trail.push(
                `№ ${ref.number}: версий с другим ИНН клиента — ${otherPayer.length} (${[...new Set(otherPayer.map(invoice => invoice.clientInn))].join(', ')}), плательщик ${record.inn}`,
            );
        }
        return {
            list: list.filter(invoice => !otherPayer.includes(invoice)),
            otherPayer,
        };
    }

    private allocationOf(
        record: OnecPaymentRecord,
        invoiceId: string,
        sum: number,
    ): InvoiceAllocationInput {
        return {
            portalId: record.portalId,
            operationId: record.id,
            paymentId: record.paymentId,
            invoiceId,
            sum: roundMoney(sum),
            paymentDate: record.paymentDate,
        };
    }
}
