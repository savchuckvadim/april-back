import type { KpiDigestPresentationsMode } from '../constants/digest-presentations-mode.const';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import type { DigestCheckpoint } from '../lib/digest-superseded.error';
import type { DigestTimings } from './digest-timings.type';

export interface DigestGenerateOptions {
    /** Обойти чтение партиций и конверта (запись — всегда, write-through). */
    forceRefresh?: boolean;
    /** «Сейчас» для TTL закрытого/открытого дня (тесты). */
    now?: Date;
    /** Попытка задачи очереди (строка замера): 1 — первая. */
    attempt?: number;
    /**
     * Проверка между этапами: обычная задача при «Пересчитать» новее
     * останавливается (DigestSupersededError), ничего не записав.
     */
    checkpoint?: DigestCheckpoint;
    /**
     * Готовая копия (решение владельца 22.12.2026): сегодняшние части живут
     * до конца местного дня портала, а не короткий буфер. Включает воркер
     * там, где копию обновляет фон; иначе части свежеют, как раньше.
     */
    keepToday?: boolean;
    /**
     * Предельный возраст готовой копии при открытии человеком (мс): часть и
     * партиция задач старше пересобираются запросом, моложе — берутся как
     * есть. Считает вызывающий по интервалу фона (digestCopyMaxAgeMs);
     * нет — копия берётся как есть до конца дня.
     */
    copyMaxAgeMs?: number;
    /**
     * Дайджест по частям: после основы и после задач, если следующая часть
     * не успела за окно, пишется конверт `partial` и зовётся `onPartial`.
     * Нет — только итог, как раньше.
     */
    progressive?: boolean;
    /**
     * Промежуточный ответ записан в конверт: отправить клиенту (воркер — WS
     * `kpi-report:digest:partial`). Сбой — только предупреждение в журнал.
     */
    onPartial?: (report: KpiDigestReportDto) => Promise<void>;
    /** Окно «следующая часть успела» (мс); нет — KPI_DIGEST_PARTIAL_GRACE_MS. */
    partialGraceMs?: number;
    /**
     * Когда считать презентации и продажи (часть C): `onDemand` — только
     * готовые из кэша, иначе раздел `deferred`; нет или `now` — как раньше.
     * «Пересчитать» считает их при любом значении.
     */
    presentations?: KpiDigestPresentationsMode;
    /** Замер готового дайджеста по частям (метрики воркера). */
    onTimings?: (timings: DigestTimings) => void;
}
