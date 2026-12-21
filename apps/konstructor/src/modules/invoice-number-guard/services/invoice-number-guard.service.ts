import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import {
    CounterNumberService,
    CounterType,
} from '@lib/portal-lib/konstructor/document-counter';
import {
    KonstructorInvoiceService,
    type InvoiceProviderRefs,
} from '@app/konstructor/modules/konstructor-invoice';
import type { PlannedInvoice } from '@app/konstructor/offer-word/lib/invoice-plan.util';
import {
    findNumberConflicts,
    InvoiceNumberConflict,
} from '../lib/find-number-conflicts';

/** Поле сделки с номером счёта (код портала), как его пишет экран КП. */
export const INVOICE_NUMBER_DEAL_FIELD = 'invoice_number';

/** Сколько раз взять новый номер, если и он занят (ручные номера, запасной номер счётчика). */
const MAX_RENUMBER_ATTEMPTS = 3;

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

/**
 * Сторож номера счёта. Один номер — один состав: если номер генерации уже
 * выдан счётом с другим составом (менеджер пересобрал набор под тем же
 * номером или вписал занятый номер руками), сервер берёт следующий номер у
 * нумератора тех же реквизитов, тем же счётчиком, что экран КП. Новый номер
 * возвращается в ответе генерации.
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
                `${request.domain}: номер счёта ${base} не сверен с журналом, оставлен как есть: ${error instanceof Error ? error.message : String(error)}`,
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
        const refs = request.journal
            ? request.journal.refs
            : await this.invoices.resolveProviderRefs(
                  request.domain,
                  request.providerId,
              );
        if (!refs) {
            return keep(base);
        }
        const versionsOf = (number: string) =>
            this.invoices.findByRqNumber(refs.providerRqId, number);

        const conflicts = await findNumberConflicts(
            base,
            request.planned,
            versionsOf,
        );
        if (!conflicts.length) {
            return keep(base);
        }

        const tried: string[] = [];
        for (let attempt = 1; attempt <= MAX_RENUMBER_ATTEMPTS; attempt++) {
            const next = (
                await this.counter.getNextNumber(
                    refs.providerRqId,
                    CounterType.INVOICE,
                )
            ).trim();
            tried.push(next);
            if (!next) {
                break;
            }
            const busy = await findNumberConflicts(
                next,
                request.planned,
                versionsOf,
            );
            if (busy.length) {
                continue;
            }
            this.logger.log(
                `${request.domain}: номер счёта ${base} занят другим составом — выдан новый № ${next} (сделка ${request.dealId}, реквизиты ${refs.providerRqId}, попытка ${attempt})` +
                    `\nконфликт: ${describeConflicts(conflicts)}`,
                { telegram: true, domain: request.domain, onec: true },
            );
            return {
                number: next,
                renumbered: true,
                previousNumber: base,
                warning: `Состав счёта изменился, а № ${base} уже выдан с другим составом: счёт получил новый номер № ${next}.`,
            };
        }

        this.logger.warn(
            `${request.domain}: номер счёта ${base} занят другим составом, новый номер подобрать не удалось (пробовали: ${tried.join(', ') || 'нумератор пуст'}) — счёт выдан под прежним номером новой версией` +
                `\nконфликт: ${describeConflicts(conflicts)}`,
            { telegram: true, domain: request.domain, onec: true },
        );
        return keep(
            base,
            `№ ${base} уже выдан с другим составом, новый номер получить не удалось. Счёт выдан под тем же номером: при оплате его версию, возможно, придётся выбрать вручную.`,
        );
    }

    /**
     * Следующий номер нумератора реквизитов поставщика, когда менеджер номер
     * не указал. `null` — у реквизитов нет счётчика счетов: выдавать номер
     * нечем. Номер берётся до сборки и расходуется сразу: сбой сборки номер
     * не возвращает.
     */
    async allocate(refs: InvoiceProviderRefs): Promise<string | null> {
        const next = await this.counter.getNextNumberIfConfigured(
            refs.providerRqId,
            CounterType.INVOICE,
        );
        return next?.trim() || null;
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
                reason: `не записано: ${error instanceof Error ? error.message : String(error)}`,
            };
        }
    }
}
