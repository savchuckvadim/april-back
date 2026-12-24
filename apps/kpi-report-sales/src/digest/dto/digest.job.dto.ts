import type { KpiDigestPresentationsMode } from '../constants/digest-presentations-mode.const';
import { KpiDigestFiltersDto } from './digest-request.dto';

/**
 * Контракт «контроллер → воркер» (валидаторы не нужны — данные не с фронта).
 * resultKey/requestKey посчитаны контроллером — воркер пишет результат или
 * ошибку ровно в тот ключ, который опрашивает поллинг.
 */
export interface KpiDigestJob {
    domain: string;
    filters: KpiDigestFiltersDto;
    socketId?: string;
    requestKey: string;
    resultKey: string;
    forceRefresh?: boolean;
    /** Запрос автообновления: работа фоновая, с паузами (нет — ждёт человек). */
    autoRefresh?: boolean;
    /**
     * Клиент задачи показывает промежуточные ответы: задача пишет конверт
     * `partial` и шлёт `kpi-report:digest:partial` (нет — только итог).
     */
    progressive?: boolean;
    /**
     * Когда считать презентации и продажи: `onDemand` — только готовые из
     * кэша (иначе раздел `deferred`); нет — `now`, как раньше.
     */
    presentations?: KpiDigestPresentationsMode;
}
