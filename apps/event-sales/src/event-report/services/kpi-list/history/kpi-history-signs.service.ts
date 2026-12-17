import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    PBX_SALES_EVENT_FIELD_CODES,
    PBX_SALES_EVENT_FIELD_ITEM_CODES,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import type { EventReportContext } from '../../context/event-report.context';
import { positiveId } from '../../deal/deal-notice.util';
import { EEventReportEntityType } from '../../init/event-report-init.types';
import {
    isDecisionCallPlan,
    wantsTakenToWorkHistory,
} from '../event-report-kpi-signs';
import { KpiHistoryListFields } from './kpi-history-list.fields';
import { KpiHistoryReader } from './kpi-history.reader';
import {
    isFirstDecisionCallInRound,
    newClientReason,
    type KpiNewClientReason,
} from './kpi-history.rules';
import {
    EventReportKpiHistorySigns,
    KpiClientHistory,
    NO_KPI_CLIENT_HISTORY,
    NO_KPI_HISTORY_SIGNS,
} from './kpi-history.types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Порталы, о неполном слепке которых уже предупредили (раз на процесс). */
const warnedIncomplete = new Set<string>();

/** Настройки портала для правил по истории — читаются, только если нужны. */
export interface KpiHistorySignsOptions {
    /** Рубильник kpi_history_signs_enabled: выключено — история не читается. */
    enabled: () => Promise<boolean>;
    /** «Взят в работу»: N дней (taken_to_work_pause_days); 0 — условия с днями выкл. */
    pauseDays: () => Promise<number>;
}

/**
 * День, позже которого ищутся свои записи за N дней: на сутки шире окна
 * (дата фильтра — без времени и в UTC), точная граница — в правиле.
 */
const ownSinceDay = (now: number, pauseDays: number): string =>
    new Date(now - (pauseDays + 1) * DAY_MS).toISOString().slice(0, 10);

/**
 * Автоматические признаки по истории клиента в «ОП KPI» — ДО записи
 * отчёта (решения владельца 17.12.2026):
 *  - «Взят в работу» — компания новая для менеджера ({@link newClientReason});
 *  - «На решение» — первый звонок по решению менеджера по сделке после её
 *    последней «Доработки» ({@link isFirstDecisionCallInRound}); сделки
 *    ещё нет (создаётся этим отчётом) — первый заход без запроса.
 *
 * Только при включённом рубильнике портала и при поле «Признаки события» в
 * списке KPI; история — одна пачка на инстансе отчёта ({@link KpiHistoryReader})
 * и только когда отчёт под правило подходит. История не прочиталась —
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
        if (!(await options.enabled())) return NO_KPI_HISTORY_SIGNS;
        // Слепок списка неполный (поля или пункта нет) — выборка была бы
        // неточной: истории нет, признаков по ней нет.
        const { fields, missing } = KpiHistoryListFields.inspect(this.portal);
        if (!fields) {
            this.warnIncomplete(ctx.domain, missing);
            return NO_KPI_HISTORY_SIGNS;
        }

        const now = ctx.nowDate.getTime();
        const dealId = decision ? positiveId(ctx.currentBaseDeal?.ID) : null;
        const pauseDays =
            companyId !== null ? Math.max(0, await options.pauseDays()) : 0;
        const history: KpiClientHistory =
            companyId !== null || dealId !== null
                ? await new KpiHistoryReader(this.bitrix, this.portal).read(
                      {
                          companyId,
                          dealId,
                          managerId,
                          ownSinceDay:
                              pauseDays > 0
                                  ? ownSinceDay(now, pauseDays)
                                  : null,
                      },
                      fields,
                  )
                : NO_KPI_CLIENT_HISTORY;
        const reason = this.takenToWorkReason(
            ctx,
            history,
            companyId,
            managerId,
            pauseDays,
        );
        const sentToDecision =
            decision &&
            (dealId === null ||
                (history.dealPlans !== null &&
                    history.ownDecisionPlans !== null &&
                    isFirstDecisionCallInRound({
                        dealPlans: history.dealPlans,
                        ownDecisionPlans: history.ownDecisionPlans,
                        managerId,
                    })));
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

    /** Предупреждение о неполном слепке — один раз на портал и процесс. */
    private warnIncomplete(domain: string, missing: readonly string[]): void {
        if (warnedIncomplete.has(domain)) return;
        warnedIncomplete.add(domain);
        this.logger.warn(
            `[${domain}] автопризнаки по истории не ставятся: в слепке списка ` +
                `«ОП KPI» нет ${missing.join(', ')}`,
        );
    }

    /** «Взят в работу» по истории компании; не читалась или не прочиталась — null. */
    private takenToWorkReason(
        ctx: EventReportContext,
        history: KpiClientHistory,
        companyId: number | null,
        managerId: number,
        pauseDays: number,
    ): KpiNewClientReason | null {
        if (companyId === null || history.companyDone === null) return null;
        // Своих записей за N дней не читали (N = 0) — пусто; не прочитались — нет признака.
        const ownRecentDone = pauseDays > 0 ? history.ownRecentDone : [];
        if (ownRecentDone === null) return null;
        return newClientReason({
            companyDone: history.companyDone,
            ownRecentDone,
            managerId,
            now: ctx.nowDate.getTime(),
            pauseDays,
            companyInRefusal: this.isCompanyInRefusal(ctx),
        });
    }

    /**
     * Статус работы компании перед отчётом — «Отказ» (поле «ОП Статус
     * Работы» карточки, пункт по коду: id у порталов свои). Компания
     * читается до записи — значение ещё прежнее.
     */
    private isCompanyInRefusal(ctx: EventReportContext): boolean {
        const company = ctx.company as Record<string, unknown> | null;
        const field = this.portal.getEntityFieldByCode(
            EEventReportEntityType.COMPANY,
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
