import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    PBX_SALES_EVENT_FIELD_CODES,
    PBX_SALES_EVENT_FIELD_ITEM_CODES,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import type { EventReportContext } from '../../context/event-report.context';
import { positiveId } from '../../deal/deal-notice.util';
import {
    isDecisionCallPlan,
    wantsTakenToWorkHistory,
} from '../event-report-kpi-signs';
import { KpiHistoryReader } from './kpi-history.reader';
import {
    isFirstDecisionCallInRound,
    newClientReason,
    type KpiNewClientReason,
} from './kpi-history.rules';
import {
    EventReportKpiHistorySigns,
    NO_KPI_HISTORY_SIGNS,
} from './kpi-history.types';

/** Настройки портала для правил по истории — читаются, только если нужны. */
export interface KpiHistorySignsOptions {
    /** «Взят в работу»: дней без записей KPI (taken_to_work_pause_days); 0 — выкл. */
    pauseDays: () => Promise<number>;
}

/**
 * Автоматические признаки по истории клиента в «ОП KPI» — ДО записи
 * отчёта (решения владельца 17.12.2026):
 *  - «Взят в работу» — компания новая для менеджера ({@link newClientReason});
 *  - «На решение» — первый звонок по решению менеджера по сделке после её
 *    последней «Доработки» ({@link isFirstDecisionCallInRound}); сделки
 *    ещё нет (создаётся этим отчётом) — первый заход без запроса.
 *
 * История — одна пачка на инстансе отчёта ({@link KpiHistoryReader}), и
 * только когда отчёт под правило подходит. История не прочиталась —
 * признак по ней не ставится, отчёт уходит как обычно.
 *
 * Не @Injectable: инстанс Битрикса домена приходит в конструктор.
 */
export class EventReportKpiHistorySignsService {
    private readonly logger = new Logger(
        EventReportKpiHistorySignsService.name,
    );

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /**
     * Решает признаки и кладёт их в признаки записей контекста. Любой сбой
     * — без признаков по истории и предупреждение: отчёт важнее.
     */
    async apply(
        ctx: EventReportContext,
        options: KpiHistorySignsOptions,
    ): Promise<void> {
        let history = NO_KPI_HISTORY_SIGNS;
        try {
            history = await this.resolve(ctx, options);
        } catch (error) {
            this.logger.warn(
                `автопризнаки по истории не решены — не ставятся: ${(error as Error).message}`,
            );
        }
        ctx.setKpiSigns({ ...ctx.kpiSigns, history });
    }

    async resolve(
        ctx: EventReportContext,
        options: KpiHistorySignsOptions,
    ): Promise<EventReportKpiHistorySigns> {
        const companyId = wantsTakenToWorkHistory(ctx)
            ? positiveId(ctx.entityId)
            : null;
        const decision = isDecisionCallPlan(ctx);
        if (companyId === null && !decision) return NO_KPI_HISTORY_SIGNS;
        const managerId = ctx.workResponsibleId;
        if (!(managerId > 0)) return NO_KPI_HISTORY_SIGNS;
        const dealId = decision ? positiveId(ctx.currentBaseDeal?.ID) : null;

        const history = await new KpiHistoryReader(
            this.bitrix,
            this.portal,
        ).read({ companyId, dealId });
        const reason: KpiNewClientReason | null =
            companyId !== null && history.company !== null
                ? newClientReason({
                      records: history.company,
                      managerId,
                      now: ctx.nowDate.getTime(),
                      pauseDays: Math.max(0, await options.pauseDays()),
                      companyInRefusal: this.isCompanyInRefusal(ctx),
                  })
                : null;
        const sentToDecision =
            decision &&
            (dealId === null ||
                (history.deal !== null &&
                    isFirstDecisionCallInRound(history.deal, managerId)));
        this.logger.log(
            `[${ctx.domain}] автопризнаки по истории: менеджер ${managerId}` +
                (companyId !== null
                    ? `, компания ${companyId} — «Взят в работу»: ${reason ?? 'нет'}`
                    : '') +
                (decision
                    ? `, сделка ${dealId ?? 'новая'} — «На решение»: ${sentToDecision ? 'да' : 'нет'}`
                    : ''),
        );
        return { takenToWork: reason !== null, sentToDecision };
    }

    /**
     * Статус работы компании перед отчётом — «Отказ» (поле «ОП Статус
     * Работы» карточки, пункт по коду: id у порталов свои). Компания
     * читается до записи — значение ещё прежнее.
     */
    private isCompanyInRefusal(ctx: EventReportContext): boolean {
        const company = ctx.company as Record<string, unknown> | null;
        const field = this.portal.getEntityFieldByCode(
            'company',
            PBX_SALES_EVENT_FIELD_CODES.op_work_status,
        );
        if (!company || !field) return false;
        const raw = company[this.portal.getFieldBitrixId(field)];
        if (typeof raw !== 'string' && typeof raw !== 'number') return false;
        const item = field.items?.find(
            entry => String(entry.bitrixId) === String(raw),
        );
        return (
            item?.code ===
            PBX_SALES_EVENT_FIELD_ITEM_CODES.op_work_status.op_status_fail
        );
    }
}
