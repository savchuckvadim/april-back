import { Injectable, Logger } from '@nestjs/common';
import { AlertThrottle } from '@lib/logger';
import { PBXService } from '@lib/pbx';
import {
    CounterNumberService,
    CounterType,
    ONEC_DOCUMENT_NUMBER_MAX_LENGTH,
} from '@lib/portal-lib/konstructor/document-counter';
import {
    KonstructorInvoiceService,
    type InvoiceProviderRefs,
} from '@app/konstructor/modules/konstructor-invoice';
import type { PlannedInvoice } from '@app/konstructor/offer-word/lib/invoice-plan.util';
import {
    findNumberConflicts,
    InvoiceNumberConflict,
    type VersionsOfNumber,
} from '../lib/find-number-conflicts';
import {
    baseNumberBudget,
    longestPlannedNumber,
} from '../lib/onec-number-length';

/** Поле сделки с номером счёта (код портала), как его пишет экран КП. */
export const INVOICE_NUMBER_DEAL_FIELD = 'invoice_number';

/** Сколько раз взять новый номер, если и он занят (ручные номера, запасной номер счётчика). */
const MAX_RENUMBER_ATTEMPTS = 3;

/**
 * Сколько запасных номеров перебрать для пустого номера без нумератора, если
 * выпавший уже занят в журнале. Случайная часть короткая, поэтому попыток
 * больше, чем при перенумерации.
 */
const MAX_FALLBACK_ATTEMPTS = 10;

/** Тревога «у реквизитов нет нумератора» в Telegram: одна на реквизиты за сутки. */
const FALLBACK_ALERT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Откуда номер, который выдал сервер. */
export const ALLOCATED_NUMBER_SOURCE = {
    /** Нумератор счетов реквизитов поставщика. */
    counter: 'counter',
    /** Запасной номер: у реквизитов нет нумератора счетов. */
    fallback: 'fallback',
} as const;

export type AllocatedNumberSource =
    (typeof ALLOCATED_NUMBER_SOURCE)[keyof typeof ALLOCATED_NUMBER_SOURCE];

/** Номер, который сервер выдал вместо пустого или занятого. */
export interface AllocatedInvoiceNumber {
    readonly number: string;
    readonly source: AllocatedNumberSource;
}

/** Для какой генерации выдаётся номер: сверка с журналом и лог. */
export interface InvoiceAllocationRequest {
    readonly domain: string;
    readonly dealId: number | string | null | undefined;
    /** Счета генерации (план сборки): номера N, N-1… сверяются все. */
    readonly planned: readonly PlannedInvoice[];
}

/**
 * Журнал портала, уже прочитанный вызывающим: признак включения и реквизиты
 * поставщика. С ним сторож не читает их заново (ручка «только счёт» держит
 * их в контексте запроса).
 */
export interface InvoiceJournalContext {
    readonly enabled: boolean;
    readonly refs: InvoiceProviderRefs | null;
}

/** Что известно о генерации до сборки счетов. */
export interface InvoiceNumberRequest {
    readonly domain: string;
    readonly dealId: number | string | null | undefined;
    /** Поставщик документа (`agents.id`). */
    readonly providerId: number;
    /** Номер из запроса (поле экрана КП или нумератор). */
    readonly baseNumber: string | null | undefined;
    /** Счета генерации с номерами и составом (план сборки). */
    readonly planned: readonly PlannedInvoice[];
    /** Журнал портала, если вызывающий его уже прочитал. */
    readonly journal?: InvoiceJournalContext;
}

/** Итог записи номера в поле сделки. */
export interface DealNumberWrite {
    readonly written: boolean;
    /** Что произошло: «записано» или причина, почему нет. */
    readonly reason: string;
}

/** Решение по номеру: с каким базовым номером собирать счета. */
export interface InvoiceNumberDecision {
    readonly number: string;
    readonly renumbered: boolean;
    /** Номер из запроса, когда его заменили. */
    readonly previousNumber: string | null;
    /** Текст менеджеру в предупреждения генерации. */
    readonly warning: string | null;
}

const keep = (number: string, warning: string | null = null) => ({
    number,
    renumbered: false,
    previousNumber: null,
    warning,
});

const describeConflicts = (conflicts: readonly InvoiceNumberConflict[]) =>
    conflicts
        .map(
            conflict =>
                `${conflict.number}: выдан «${conflict.issued}», сейчас «${conflict.planned}»`,
        )
        .join('; ');

const reasonOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Сторож номера счёта. Один номер — один состав: если номер генерации уже
 * выдан счётом с другим составом (менеджер пересобрал набор под тем же
 * номером или вписал занятый номер руками), сервер берёт следующий номер у
 * нумератора тех же реквизитов, тем же счётчиком, что экран КП. Нумератора
 * у реквизитов нет — запасной номер тем же правилом, что у КП, с местом под
 * «-1», «-2»… счетов генерации. Новый номер возвращается в ответе генерации.
 *
 * Решение и запись разделены: `decide` только решает и берёт номер у
 * нумератора, а в поле сделки номер пишет `writeDealNumber`, и звать его
 * нужно после того, как счёт собран и файл записан. Иначе сбой сборки оставил
 * бы в сделке номер, под которым счёта нет.
 *
 * Работает на порталах с журналом счетов (включена «Счета в конструкторе» или
 * «Счета и оплаты из 1С»): без журнала сверять не с чем. Любой сбой оставляет номер из запроса: счёт
 * клиенту важнее, журнал разведёт версии номера сам.
 */
@Injectable()
export class InvoiceNumberGuardService {
    private readonly logger = new Logger('1С: обмен');
    private readonly fallbackAlerts = new AlertThrottle(
        FALLBACK_ALERT_WINDOW_MS,
    );

    constructor(
        private readonly invoices: KonstructorInvoiceService,
        private readonly counter: CounterNumberService,
        private readonly pbx: PBXService,
    ) {}

    async decide(
        request: InvoiceNumberRequest,
    ): Promise<InvoiceNumberDecision> {
        const base = (request.baseNumber ?? '').trim();
        if (!base || !request.planned.length) {
            return keep(base);
        }
        try {
            return await this.decideChecked(request, base);
        } catch (error) {
            this.logger.warn(
                `${request.domain}: номер счёта ${base} не сверен с журналом, оставлен как есть: ${reasonOf(error)}`,
                { telegram: true, domain: request.domain, onec: true },
            );
            return keep(base);
        }
    }

    private async decideChecked(
        request: InvoiceNumberRequest,
        base: string,
    ): Promise<InvoiceNumberDecision> {
        const enabled =
            request.journal?.enabled ??
            (await this.invoices.isEnabled(request.domain));
        if (!enabled) {
            return keep(base);
        }
        const decision = await this.renumberIfBusy(request, base);
        this.warnTooLong(request, decision.number);
        return decision;
    }

    /** Номер занят счётом с другим составом — новый у нумератора или запасной. */
    private async renumberIfBusy(
        request: InvoiceNumberRequest,
        base: string,
    ): Promise<InvoiceNumberDecision> {
        const refs = request.journal
            ? request.journal.refs
            : await this.invoices.resolveProviderRefs(
                  request.domain,
                  request.providerId,
              );
        if (!refs) {
            return keep(base);
        }
        const conflicts = await findNumberConflicts(
            base,
            request.planned,
            this.versionsOf(refs, ALLOCATED_NUMBER_SOURCE.counter),
        );
        if (!conflicts.length) {
            return keep(base);
        }

        const tried: string[] = [];
        for (let attempt = 1; attempt <= MAX_RENUMBER_ATTEMPTS; attempt++) {
            const next = await this.draw(refs, request.planned);
            tried.push(next.number);
            const busy = await findNumberConflicts(
                next.number,
                request.planned,
                this.versionsOf(refs, next.source),
            );
            if (busy.length) {
                continue;
            }
            this.reportFallback(request, refs, next);
            this.logger.log(
                `${request.domain}: номер счёта ${base} занят другим составом — выдан новый № ${next.number} (сделка ${request.dealId}, реквизиты ${refs.providerRqId}, попытка ${attempt})` +
                    `\nконфликт: ${describeConflicts(conflicts)}`,
                { telegram: true, domain: request.domain, onec: true },
            );
            return {
                number: next.number,
                renumbered: true,
                previousNumber: base,
                warning: `Состав счёта изменился, а № ${base} уже выдан с другим составом: счёт получил новый номер № ${next.number}.`,
            };
        }

        this.logger.warn(
            `${request.domain}: номер счёта ${base} занят другим составом, новый номер подобрать не удалось (пробовали: ${tried.join(', ')}) — счёт выдан под прежним номером новой версией` +
                `\nконфликт: ${describeConflicts(conflicts)}`,
            { telegram: true, domain: request.domain, onec: true },
        );
        return keep(
            base,
            `№ ${base} уже выдан с другим составом, новый номер получить не удалось. Счёт выдан под тем же номером: при оплате его версию, возможно, придётся выбрать вручную.`,
        );
    }

    /**
     * Номер для счёта, когда менеджер номер не указал.
     *
     * - У реквизитов поставщика есть нумератор счетов: его следующий номер
     *   (с журналом не сверяется, как и раньше).
     * - Нумератора нет: запасной номер счёта тем же правилом, что у КП
     *   (`fallbackInvoiceNumber`), с местом под «-1», «-2»… всех счетов
     *   генерации. Номера генерации сверяются с журналом так же, как при
     *   перенумерации, по всем реквизитам портала; занят — берётся новый
     *   запасной, до `MAX_FALLBACK_ATTEMPTS` раз. Сверка упала — номер
     *   выдаётся без неё: счёт важнее.
     *
     * `null` — свободного запасного номера подобрать не удалось. Номер
     * берётся до сборки и расходуется сразу: сбой сборки его не возвращает.
     */
    async allocate(
        refs: InvoiceProviderRefs,
        request: InvoiceAllocationRequest,
    ): Promise<AllocatedInvoiceNumber | null> {
        const first = await this.draw(refs, request.planned);
        if (first.source === ALLOCATED_NUMBER_SOURCE.counter) {
            this.warnTooLong(request, first.number);
            return first;
        }

        const versionsOf = this.versionsOf(refs, first.source);
        const tried: string[] = [];
        let next = first;
        for (let attempt = 1; attempt <= MAX_FALLBACK_ATTEMPTS; attempt++) {
            if (attempt > 1) {
                next = this.fallbackFor(refs, request.planned);
            }
            tried.push(next.number);
            let busy: InvoiceNumberConflict[];
            try {
                busy = await findNumberConflicts(
                    next.number,
                    request.planned,
                    versionsOf,
                );
            } catch (error) {
                this.logger.warn(
                    `${request.domain}: запасной номер счёта № ${next.number} не сверен с журналом, выдан без сверки: ${reasonOf(error)}`,
                    { telegram: true, domain: request.domain, onec: true },
                );
                this.reportFallback(request, refs, next);
                return next;
            }
            if (!busy.length) {
                this.reportFallback(request, refs, next);
                return next;
            }
        }

        this.logger.warn(
            `${request.domain}: у реквизитов ${refs.providerRqId} нет нумератора счетов, свободный запасной номер подобрать не удалось (сделка ${request.dealId}, пробовали: ${tried.join(', ')})`,
            { telegram: true, domain: request.domain, onec: true },
        );
        return null;
    }

    /**
     * Номер-кандидат: следующий у нумератора счетов реквизитов, без
     * нумератора — запасной.
     */
    private async draw(
        refs: InvoiceProviderRefs,
        planned: readonly PlannedInvoice[],
    ): Promise<AllocatedInvoiceNumber> {
        const counted = (
            await this.counter.getNextNumberIfConfigured(
                refs.providerRqId,
                CounterType.INVOICE,
            )
        )?.trim();
        return counted
            ? { number: counted, source: ALLOCATED_NUMBER_SOURCE.counter }
            : this.fallbackFor(refs, planned);
    }

    /** Запасной номер, который вместе с «-1», «-2»… генерации влезает в поле 1С. */
    private fallbackFor(
        refs: InvoiceProviderRefs,
        planned: readonly PlannedInvoice[],
    ): AllocatedInvoiceNumber {
        return {
            number: this.counter.fallbackInvoiceNumber(
                refs.providerRqId,
                baseNumberBudget(planned),
            ),
            source: ALLOCATED_NUMBER_SOURCE.fallback,
        };
    }

    /**
     * Версии номера в журнале. Номер нумератора считается по реквизитам. У
     * запасного номера — по всем реквизитам портала: обрезанный длинный
     * rqId мог дать номер других реквизитов.
     */
    private versionsOf(
        refs: InvoiceProviderRefs,
        source: AllocatedNumberSource,
    ): VersionsOfNumber {
        return source === ALLOCATED_NUMBER_SOURCE.fallback
            ? (number: string) =>
                  this.invoices.findByNumber(refs.portalId, number)
            : (number: string) =>
                  this.invoices.findByRqNumber(refs.providerRqId, number);
    }

    /**
     * Запасной номер выдан: warn «у реквизитов нет нумератора», в Telegram не
     * чаще раза в сутки на реквизиты.
     */
    private reportFallback(
        request: Pick<InvoiceAllocationRequest, 'domain' | 'dealId'>,
        refs: InvoiceProviderRefs,
        issued: AllocatedInvoiceNumber,
    ): void {
        if (issued.source !== ALLOCATED_NUMBER_SOURCE.fallback) {
            return;
        }
        const meta = { domain: request.domain, onec: true };
        const alert = this.fallbackAlerts.allow(
            String(refs.providerRqId),
            Date.now(),
        );
        this.logger.warn(
            `${request.domain}: у реквизитов ${refs.providerRqId} нет нумератора счетов, выдан запасной номер № ${issued.number} (сделка ${request.dealId}). Нумератор счетов настраивается в админке, в нумераторах реквизитов`,
            alert ? { ...meta, telegram: true } : meta,
        );
    }

    /**
     * Номер счёта генерации (N, N-1, N-2…) длиннее поля номера 1С: номер
     * выдаётся без сокращения, владельцу warn. Номер мог прийти от
     * нумератора, с экрана КП или руками.
     */
    private warnTooLong(
        request: Pick<
            InvoiceAllocationRequest,
            'domain' | 'dealId' | 'planned'
        >,
        number: string,
    ): void {
        const longest = longestPlannedNumber(number, request.planned);
        if (!number || longest.length <= ONEC_DOCUMENT_NUMBER_MAX_LENGTH) {
            return;
        }
        this.logger.warn(
            `${request.domain}: номер счёта № ${number}${longest === number ? '' : ` (в генерации до № ${longest})`} длиннее ${ONEC_DOCUMENT_NUMBER_MAX_LENGTH} знаков: в 1С его не ввести целиком, сделка ${request.dealId}. Номер выдан без сокращения; номер нумератора укорачивается в его настройке в админке`,
            { domain: request.domain, onec: true },
        );
    }

    /**
     * Номер — в поле сделки `invoice_number`, как его пишет экран КП: при
     * следующем открытии конструктор подставит его. Звать после того, как
     * счёт собран и записан в сделку. Поля нет на портале или запись упала:
     * номер остаётся в документе и в журнале, причина возвращается и идёт
     * в лог.
     */
    async writeDealNumber(
        domain: string,
        dealIdRaw: number | string | null | undefined,
        number: string,
    ): Promise<DealNumberWrite> {
        const result = await this.tryWriteDealNumber(domain, dealIdRaw, number);
        const text = `${domain}: номер счёта № ${number}, поле сделки «${INVOICE_NUMBER_DEAL_FIELD}» (сделка ${dealIdRaw}): ${result.reason}`;
        if (result.written) {
            this.logger.log(text);
        } else {
            this.logger.warn(text, { domain, onec: true });
        }
        return result;
    }

    /**
     * Номер счёта следующего периода отдела сервиса — в поле его элемента
     * смарта: так же, как `writeDealNumber` пишет в сделку, и с теми же
     * правилами на случай сбоя.
     */
    async writeNextPeriodNumber(
        domain: string,
        smartId: number,
        number: string,
    ): Promise<DealNumberWrite> {
        const result = await this.tryWriteNextPeriodNumber(
            domain,
            smartId,
            number,
        );
        const text = `${domain}: номер счёта № ${number}, поле «${INVOICE_NUMBER_DEAL_FIELD}» следующего периода (элемент ${smartId}): ${result.reason}`;
        if (result.written) {
            this.logger.log(text);
        } else {
            this.logger.warn(text, { domain, onec: true });
        }
        return result;
    }

    private async tryWriteNextPeriodNumber(
        domain: string,
        smartId: number,
        number: string,
    ): Promise<DealNumberWrite> {
        try {
            const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
            const smart = portal.getSmartByType('service_offer');
            const field = smart?.bitrixfields.find(
                item => item.code === INVOICE_NUMBER_DEAL_FIELD,
            );
            if (!smart?.entityTypeId || !field?.bitrixCamelId) {
                return { written: false, reason: 'поля нет на портале' };
            }
            await bitrix.item.update(
                smartId,
                // библиотека типизирует entityTypeId константой сделки
                String(smart.entityTypeId) as never,
                { [field.bitrixCamelId]: number },
            );
            return { written: true, reason: 'записано' };
        } catch (error) {
            return {
                written: false,
                reason: `не записано: ${reasonOf(error)}`,
            };
        }
    }

    private async tryWriteDealNumber(
        domain: string,
        dealIdRaw: number | string | null | undefined,
        number: string,
    ): Promise<DealNumberWrite> {
        const dealId = Number(dealIdRaw);
        if (!Number.isInteger(dealId) || dealId <= 0) {
            return { written: false, reason: 'сделки нет' };
        }
        try {
            const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
            const field = portal.getEntityFieldByCode(
                'deal',
                INVOICE_NUMBER_DEAL_FIELD,
            );
            if (!field) {
                return { written: false, reason: 'поля нет на портале' };
            }
            await bitrix.deal.update(dealId, {
                [portal.getFieldBitrixId(field)]: number,
            });
            return { written: true, reason: 'записано' };
        } catch (error) {
            return {
                written: false,
                reason: `не записано: ${reasonOf(error)}`,
            };
        }
    }
}
