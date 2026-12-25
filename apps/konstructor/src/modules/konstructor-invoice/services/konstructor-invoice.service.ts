import {
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { PageSlice, PageWindow } from '@lib/shared';
import {
    ProviderService,
    type RqEntity,
} from '@lib/portal-lib/konstructor/provider';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { KonstructorInvoiceRepository } from '../repositories/konstructor-invoice.repository';
import {
    AllocationRelease,
    INVOICE_SET_KIND,
    InvoiceAllocation,
    InvoiceActionFlags,
    InvoiceActionResult,
    InvoiceAllocationInput,
    InvoiceDealGroup,
    InvoiceFilter,
    InvoicePaymentChange,
    InvoiceProviderRefs,
    InvoiceStatus,
    IssuedInvoice,
    IssuedInvoiceInput,
    IssuedNumberMatch,
    JOURNAL_WRITE_OUTCOME,
} from '../type/konstructor-invoice.type';
import { fingerprintInvoice } from '../lib/invoice-fingerprint';
import {
    longestDigitGroup,
    normalizeInvoiceNumber,
} from '../lib/normalize-invoice-number';
import { describeJournalWrite } from '../lib/describe-journal-write';
import { groupInvoiceDeal } from '../lib/group-invoice-deal';
import {
    describeActionDenial,
    resolveInvoiceActions,
} from '../lib/invoice-actions';
import { InvoicesIssuedEvent } from '../events/invoice-issued.event';
import { InvoiceSideEffectsService } from './invoice-side-effects.service';

/** Короче группа цифр не годится для отбора подстрокой: «1» есть почти в каждом номере. */
const MIN_DIGIT_GROUP = 2;

const REMOVE_WITH_PAY_LINK_MESSAGE =
    'По счёту выдана ссылка на оплату: удалить его нельзя, только аннулировать';

/** Предупреждение об аннулировании счёта с выданной ссылкой на оплату. */
export const payLinkStillWorks = (number: string): string =>
    `По счёту № ${number} выдана ссылка на оплату, она продолжает работать: предупредите клиента.`;

/**
 * Журнал выданных счетов: запись при сборке счёта и поиск при оплате.
 * Пишется только на порталах, где включена хотя бы одна настройка: «Счета в
 * конструкторе: журнал и вкладка» или «Счета и оплаты из 1С».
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
        private readonly sideEffects: InvoiceSideEffectsService,
    ) {}

    /**
     * Работает ли на портале журнал счетов (и сторож номера): включена хотя
     * бы одна из настроек конструктора `konstructor_invoices_enabled` («Счета
     * в конструкторе») или `onec_invoices_enabled` («Счета и оплаты из 1С»).
     * Настройка не прочиталась — считаем выключенным: журнал не пишется,
     * генерация идёт как обычно.
     */
    async isEnabled(domain: string): Promise<boolean> {
        const flags = await this.readFlags(domain);
        return flags.konstructor || flags.onec;
    }

    /**
     * Открыт ли 1С доступ к счетам и оплатам: строго настройка
     * `onec_invoices_enabled`. Журнал, включённый для вкладки «Счета», 1С
     * ничего не открывает.
     */
    async isOnecEnabled(domain: string): Promise<boolean> {
        return (await this.readFlags(domain)).onec;
    }

    private async readFlags(
        domain: string,
    ): Promise<{ konstructor: boolean; onec: boolean }> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.konstructor,
            );
            return {
                konstructor: Boolean(settings.konstructorInvoicesEnabled),
                onec: Boolean(settings.onecInvoicesEnabled),
            };
        } catch (error) {
            this.logger.warn(
                `${domain}: настройки счетов не прочитаны, журнал счетов пропущен: ${error instanceof Error ? error.message : String(error)}`,
            );
            return { konstructor: false, onec: false };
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
            const text = `${input.domain}: журнал счетов — ${describeJournalWrite(result)}`;
            const meta = { telegram: true, domain: input.domain, onec: true };
            if (result.outcome === JOURNAL_WRITE_OUTCOME.taken) {
                // строка другой сделки: этому счёту её id не отдаём
                this.logger.warn(text, meta);
                return null;
            }
            if (result.outcome === JOURNAL_WRITE_OUTCOME.conflict) {
                this.logger.warn(text, meta);
            } else {
                this.logger.log(text, meta);
            }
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
                `${event.domain}: журнал счетов выключен (ни «Счета в конструкторе», ни «Счета и оплаты из 1С»), ${event.invoices.length} счетов сделки ${event.dealId} не записано`,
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

        return this.registerIssuedWithRefs(event, refs);
    }

    /**
     * Запись счетов события, когда портал и реквизиты поставщика уже
     * известны вызывающему (ручка «только счёт» находит их один раз на
     * запрос). Признак журнала и поставщика здесь заново не читаются.
     */
    async registerIssuedWithRefs(
        event: InvoicesIssuedEvent,
        refs: InvoiceProviderRefs,
    ): Promise<IssuedInvoice[]> {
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
                variantSmartId: draft.variantSmartId ?? event.variantSmartId,
                userId: event.userId,
                managerUserId: event.managerUserId ?? null,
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
        return this.refsOf(portalId, rq);
    }

    /**
     * Ссылки журнала по реквизитам поставщика, которые вызывающий уже
     * прочитал (список поставщиков портала): без повторного запроса в базу.
     */
    refsOf(
        portalId: number,
        rq: Pick<RqEntity, 'id' | 'fullname' | 'name' | 'inn'>,
    ): InvoiceProviderRefs {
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

    /**
     * Какие из номеров-кандидатов (из оплаты 1С) — номера выданных
     * неаннулированных счетов портала. Номера сравниваются через
     * `normalizeInvoiceNumber` (регистр, тире, пробелы у дефиса, похожие
     * буквы кириллицы и латиницы). ИНН клиента здесь не сужает: счёт,
     * оплаченный третьим лицом, тоже найден, а сверку ИНН делает разбор
     * оплаты (итог — спор, к человеку).
     *
     * Один запрос на все кандидаты: журнал отбирает номера по самой длинной
     * группе цифр кандидата (её нормализация не меняет); у кандидата без
     * группы из 2 цифр («7», «Г1») — точным совпадением. Сверка — здесь.
     * Разные написания одного номера возвращаются все, с ИНН организации.
     */
    async matchIssuedNumbers(
        portalId: number,
        candidates: readonly string[],
    ): Promise<IssuedNumberMatch[]> {
        const wanted = new Set<string>();
        const digits = new Set<string>();
        const exact = new Set<string>();
        for (const candidate of candidates) {
            const key = normalizeInvoiceNumber(candidate);
            if (!key || wanted.has(key)) {
                continue;
            }
            wanted.add(key);
            const longest = longestDigitGroup(key);
            if (longest.length >= MIN_DIGIT_GROUP) {
                digits.add(longest);
            } else {
                exact.add(candidate.trim());
                exact.add(key);
            }
        }
        if (!wanted.size) {
            return [];
        }
        const rows = await this.repository.findIssuedNumbers(portalId, {
            digits: [...digits],
            exact: [...exact],
        });
        return rows.flatMap(row => {
            const key = normalizeInvoiceNumber(row.number);
            return wanted.has(key) ? [{ ...row, key }] : [];
        });
    }

    /** Все версии счетов с одним из номеров; `providerInn` сужает до поставщика. */
    async findByNumbers(
        portalId: number,
        numbers: readonly string[],
        providerInn?: string | null,
    ): Promise<IssuedInvoice[]> {
        return this.repository.findByNumbers(portalId, numbers, providerInn);
    }

    /** Неоплаченные и частично оплаченные счета нескольких клиентов. */
    async findOpenByClientInns(
        portalId: number,
        clientInns: readonly string[],
    ): Promise<IssuedInvoice[]> {
        return this.repository.findOpenByClientInns(portalId, clientInns);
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

    /** Счёт сделки с действиями, которые менеджеру доступны сейчас. */
    async findByDeal(
        portalId: number,
        dealId: number,
        variantSmartId?: number | null,
    ): Promise<Array<{ invoice: IssuedInvoice; actions: InvoiceActionFlags }>> {
        const invoices = await this.repository.findByDeal(
            portalId,
            dealId,
            variantSmartId,
        );
        // следы оплат по всем счетам сделки разом, не по запросу на счёт
        const footprint = await this.repository.findPaymentFootprint(
            invoices.map(invoice => invoice.id),
        );
        return invoices.map(invoice => ({
            invoice,
            actions: resolveInvoiceActions(
                invoice,
                footprint.active.has(invoice.id),
                footprint.history.has(invoice.id),
            ),
        }));
    }

    /** Id портала по домену; null — такого портала нет. */
    async findPortalId(domain: string): Promise<number | null> {
        return this.repository.findPortalId(domain);
    }

    /** Действия, доступные по одному счёту сейчас. */
    async actionsOf(invoice: IssuedInvoice): Promise<InvoiceActionFlags> {
        const footprint = await this.repository.findPaymentFootprint([
            invoice.id,
        ]);
        return resolveInvoiceActions(
            invoice,
            footprint.active.has(invoice.id),
            footprint.history.has(invoice.id),
        );
    }

    /** Действия над счётом без побочных эффектов: итог репозитория как есть или 404 / 409. */
    private unwrap(result: InvoiceActionResult): IssuedInvoice {
        if (result.ok) {
            return result.invoice;
        }
        const text = describeActionDenial(
            result.denial,
            result.invoice?.number ?? '',
        );
        if (!result.invoice) {
            throw new NotFoundException(text);
        }
        throw new ConflictException(text);
    }

    /**
     * Аннулировать счёт. Нельзя при оплате и активных долях платежей (409).
     * В таймлайн сделки уходит комментарий; его сбой действие не отменяет.
     */
    async cancel(id: string, userId: number | null): Promise<IssuedInvoice> {
        const invoice = this.unwrap(await this.repository.cancel(id, userId));
        const linked = (await this.payLinkedIds([id])).has(id);
        if (linked) {
            await this.sideEffects.commentOnDeal(
                invoice,
                'cancelled',
                userId,
                payLinkStillWorks(invoice.number),
            );
        } else {
            await this.sideEffects.commentOnDeal(invoice, 'cancelled', userId);
        }
        return invoice;
    }

    /** Какие из счетов имеют выданную ссылку на оплату. */
    async payLinkedIds(ids: readonly string[]): Promise<Set<string>> {
        return this.repository.findPayLinkedIds(ids);
    }

    /** Вернуть аннулированный счёт в работу. Неаннулированный — 409. */
    async restore(id: string, userId: number | null): Promise<IssuedInvoice> {
        const invoice = this.unwrap(await this.repository.restore(id));
        await this.sideEffects.commentOnDeal(invoice, 'restored', userId);
        return invoice;
    }

    /**
     * Удалить аннулированный счёт без активных долей: строка журнала, файл на
     * Диске (если известен id) и комментарий в сделке. Сбой Диска и таймлайна
     * удаление не отменяет.
     */
    async remove(id: string, userId: number | null): Promise<IssuedInvoice> {
        // ссылка на оплату продолжает принимать деньги: счёт с ней не удаляется
        if ((await this.payLinkedIds([id])).has(id)) {
            throw new UserInputException(REMOVE_WITH_PAY_LINK_MESSAGE, {
                code: 'INVOICE_HAS_PAY_LINK',
            });
        }
        const invoice = this.unwrap(await this.repository.remove(id));
        await this.sideEffects.deleteDiskFile(invoice);
        await this.sideEffects.commentOnDeal(invoice, 'removed', userId);
        return invoice;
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
