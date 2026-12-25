import type { DayStoreGateWait } from '../../day-store/constants/day-store-gate.const';
import type { KpiReportPhaseListener } from '../../shared/metrics';
import type { KpiReportPartialListener } from './kpi-report-partial.type';

/** Запрос расчёта: «Пересчитать» и режим хранилища из задачи воркера. */
export interface KpiReportRequest {
    forceRefresh?: boolean;
    /** Режим `on` (из задачи); не задан — читается из настройки портала. */
    dayStore?: boolean;
    /** Сколько ждать идущую дочитку; не задано — коротко (HTTP). */
    topUpWait?: DayStoreGateWait;
    /**
     * Клиент показывает промежуточные ответы (`progressive` задачи): сюда —
     * предварительные цифры после записи конверта `partial`. Не задан —
     * только итог, как раньше.
     */
    onPartial?: KpiReportPartialListener;
    /** Время этапов расчёта (метрики воркера); не задан — не меряется. */
    onPhase?: KpiReportPhaseListener;
}
