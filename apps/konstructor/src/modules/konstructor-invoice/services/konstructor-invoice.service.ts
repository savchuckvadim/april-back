import { Injectable, Logger } from '@nestjs/common';
import { PageSlice, PageWindow } from '@lib/shared';
import { ProviderService } from '@lib/portal-lib/konstructor/provider';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { KonstructorInvoiceRepository } from '../repositories/konstructor-invoice.repository';
import {
    AllocationRelease,
    INVOICE_SET_KIND,
    InvoiceAllocation,
    InvoiceAllocationInput,
    InvoiceDealGroup,
    InvoiceFilter,
    InvoicePaymentChange,
    InvoiceProviderRefs,
    InvoiceStatus,
    IssuedInvoice,
    IssuedInvoiceInput,
} from '../type/konstructor-invoice.type';
import { fingerprintInvoice } from '../lib/invoice-fingerprint';
import { describeJournalWrite } from '../lib/describe-journal-write';
import { groupInvoiceDeal } from '../lib/group-invoice-deal';
import { InvoicesIssuedEvent } from '../events/invoice-issued.event';

/**
 * Журнал выданных счетов: запись при сборке счёта и поиск при оплате.
 * Пишется только на порталах, где в админке включены «Счета и оплаты из 1С».
 *
 * Запись журнала не должна ронять формирование документа: счёт клиенту важнее
 * строки в журнале. Поэтому сбой записи превращается в предупреждение в лог и
 * `null` в ответе (так же ведёт себя `SalesDocumentFlowService.publish`).
 * Оплата такого счёта попадёт в «нераспознанные», и её разберут в админке.
 */
@Injectable()
export class KonstructorInvoiceService {
    private readonly logger = new Logger(KonstructorInvoiceService.name);

    constructor(
        private readonly repository: KonstructorInvoiceRepository,
        private readonly appSettings: PortalAppSettingsService,
        private readonly providers: ProviderService,
    ) {}

    /**
     * Включены ли на портале счета и оплаты из 1С (настройка конструктора
     * `onec_invoices_enabled` в админке). Настройка не прочиталась — считаем
     * выключенным: журнал не пишется, генерация идёт как обычно.
     */
    async isEnabled(domain: string): Promise<boolean> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.konstructor,
            );
            return Boolean(settings.onecInvoicesEnabled);
        } catch (error) {
            this.logger.warn(
                `${domain}: настройка «Счета и оплаты из 1С» не прочитана, журнал счетов пропущен: ${error instanceof Error ? error.message : String(error)}`,
            );
            return false;
        }
    }

    /**
     * Записать выданный счёт как версию номера. Вызывается из сборки
     * документа, когда известны и номер, и состав. Тот же состав — та же
     * строка; другой состав под тем же номером — новая версия, прежние
     * помечаются заменёнными (оплаты сохраняются). `null` — записать не
     * удалось, документ это не отменяет.
     */
    async registerIssued(
        input: IssuedInvoiceInput,
    ): Promise<IssuedInvoice | null> {
        if (!input.number.trim()) {
            // без номера счёт в журнале не найти: оплата опознаёт счёт по номеру
            this.logger.warn(
                `${input.domain}: счёт сделки ${input.dealId} не записан в журнал, номер пуст`,
            );
            return null;
        }

        try {
            const fingerprint =
                input.fingerprint ??
                fingerprintInvoice({
                    setKind: input.setKind ?? INVOICE_SET_KIND.general,
                    sum: input.sum,
                    rows: input.rows ?? [],
                    complectCode: input.complectCode ?? null,
                    supplyTitle: input.supplyTitle ?? null,
                    contractType: input.contractType ?? null,
                    clientInn: input.clientInn ?? null,
                    clientType: input.clientType ?? null,
                });
            const result = await this.repository.saveIssued({
                ...input,
                fingerprint,
            });
            this.logger.log(
                `${input.domain}: журнал счетов — ${describeJournalWrite(result)}`,
                { telegram: true, domain: input.domain, onec: true },
            );
            return result.invoice;
        } catch (error) {
            this.logger.warn(
                `${input.domain}: счёт № ${input.number} сделки ${input.dealId} не записан в журнал, документ сформирован: ${error instanceof Error ? error.message : String(error)}`,
            );
            return null;
        }
    }

    /**
     * Все счета одной генерации (событие «счета выданы»). Портал и реквизиты
     * поставщика находятся по агенту. Метод не бросает исключений: журнал не
     * должен ронять генерацию. Возвращает записанные строки.
     */
    async registerIssuedEvent(
        event: InvoicesIssuedEvent,
    ): Promise<IssuedInvoice[]> {
        // функционал включается по порталу в админке
        if (!(await this.isEnabled(event.domain))) {
            this.logger.log(
                `${event.domain}: журнал счетов выключен («Счета и оплаты из 1С»), ${event.invoices.length} счетов сделки ${event.dealId} не записано`,
            );
            return [];
        }
        let refs: InvoiceProviderRefs | null;
        try {
            refs = await this.resolveProviderRefs(
                event.domain,
                event.providerId,
            );
        } catch (error) {
            this.logger.warn(
                `${event.domain}: счета сделки ${event.dealId} не записаны в журнал, поставщик ${event.providerId} не прочитан: ${error instanceof Error ? error.message : String(error)}`,
            );
            return [];
        }
        if (!refs) {
            this.logger.warn(
                `${event.domain}: счета сделки ${event.dealId} не записаны в журнал: не найден портал по домену или реквизиты поставщика ${event.providerId}`,
            );
            return [];
        }

        this.logger.log(
            `${event.domain}: пишу в журнал ${event.invoices.length} счетов сделки ${event.dealId} (поставщик ${event.providerId}, реквизиты ${refs.providerRqId}): ${event.invoices.map(draft => draft.number).join(', ')}`,
        );
        const written: IssuedInvoice[] = [];
        for (const draft of event.invoices) {
            const invoice = await this.registerIssued({
                ...draft,
                ...refs,
                domain: event.domain,
                dealId: event.dealId,
                variantSmartId: event.variantSmartId,
                userId: event.userId,
                issuedAt: event.issuedAt,
            });
            if (invoice) {
                written.push(invoice);
            }
        }
        return written;
    }

    /**
     * Портал по домену и реквизиты поставщика через ProviderService, тем же
     * путём, каким их берут КП и счёт. null — портала или реквизитов нет.
     */
    async resolveProviderRefs(
        domain: string,
        providerId: number,
    ): Promise<InvoiceProviderRefs | null> {
        const [portalId, rq] = await Promise.all([
            this.repository.findPortalId(domain),
            this.providers.findById(providerId),
        ]);
        if (!portalId || !rq) {
            return null;
        }
        return {
            portalId,
            providerRqId: rq.id,
            providerName: rq.fullname || rq.name || null,
            providerInn: rq.inn?.trim() || null,
        };
    }

    async findById(id: string): Promise<IssuedInvoice | null> {
        return this.repository.findById(id);
    }

    /**
     * Счета с таким номером. `providerInn` — ИНН нашей организации из оплаты:
     * у разных поставщиков номера считаются отдельно и могут совпасть.
     */
    async findByNumber(
        portalId: number,
        number: string,
        providerInn?: string | null,
    ): Promise<IssuedInvoice[]> {
        return this.repository.findByNumber(portalId, number, providerInn);
    }

    /** Все версии номера у реквизитов, свежие первыми. */
    async findByRqNumber(
        providerRqId: number,
        number: string,
    ): Promise<IssuedInvoice[]> {
        return this.repository.findByRqNumber(providerRqId, number);
    }

    /** Неоплаченные и частично оплаченные счета клиента: когда в оплате нет номера. */
    async findOpenByClientInn(
        portalId: number,
        clientInn: string,
    ): Promise<IssuedInvoice[]> {
        return this.repository.findOpenByClientInn(portalId, clientInn);
    }

    /** Выданные счета портала с фильтром, свежие первыми. */
    async list(
        portalId: number,
        filter: InvoiceFilter,
        window: PageWindow,
    ): Promise<PageSlice<IssuedInvoice>> {
        return this.repository.list(portalId, filter, window);
    }

    /** Выданные счета, сгруппированные по сделкам: страница считается по сделкам. */
    async listByDeal(
        portalId: number,
        filter: InvoiceFilter,
        window: PageWindow,
    ): Promise<PageSlice<InvoiceDealGroup>> {
        const slice = await this.repository.listByDeal(
            portalId,
            filter,
            window,
        );
        return {
            total: slice.total,
            items: slice.items.flatMap(invoices => {
                const group = groupInvoiceDeal(invoices);
                return group ? [group] : [];
            }),
        };
    }

    /** Оплаченные счета сделки, свежие первыми. */
    async findPaidByDeal(
        portalId: number,
        dealId: number,
    ): Promise<IssuedInvoice[]> {
        return this.repository.findPaidByDeal(portalId, dealId);
    }

    /**
     * Перераспределить оплату одной транзакцией: снять доли (`release`),
     * записать новые и пересчитать статус, оплаченную сумму и дату у каждого
     * затронутого счёта (частичные оплаты копятся).
     */
    async reallocate(
        release: AllocationRelease | null,
        allocate: readonly InvoiceAllocationInput[],
    ): Promise<InvoicePaymentChange[]> {
        return this.repository.reallocate(release, allocate);
    }

    /** Доли платежей по счёту, свежие первыми. */
    async findAllocations(invoiceId: string): Promise<InvoiceAllocation[]> {
        return this.repository.findAllocations(invoiceId);
    }

    /** Активные доли платежа 1С: их снимет перепроведение или отмена. */
    async findActiveAllocationsByPayment(
        portalId: number,
        paymentId: string,
    ): Promise<InvoiceAllocation[]> {
        return this.repository.findActiveAllocationsByPayment(
            portalId,
            paymentId,
        );
    }

    /** Активные доли операции оплаты. */
    async findActiveAllocationsByOperation(
        operationId: string,
    ): Promise<InvoiceAllocation[]> {
        return this.repository.findActiveAllocationsByOperation(operationId);
    }

    async markCancelled(id: string): Promise<IssuedInvoice | null> {
        return this.repository.markCancelled(id);
    }

    /**
     * Временная ручка backfill: отпечатки строкам до 14.12, посчитанные по их
     * полям. Сколько строк получило отпечаток.
     */
    async backfillFingerprints(portalId: number): Promise<number> {
        const rows = await this.repository.findWithoutFingerprint(portalId);
        for (const row of rows) {
            await this.repository.setFingerprint(
                row.id,
                fingerprintInvoice(row),
            );
        }
        return rows.length;
    }

    /** Чистка журнала по сроку хранения: сколько строк удалено. */
    async deleteStale(
        portalId: number,
        status: InvoiceStatus,
        olderThan: Date,
    ): Promise<number> {
        return this.repository.deleteStale(portalId, status, olderThan);
    }
}
