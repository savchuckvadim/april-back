/**
 * Презентации дайджеста по требованию (чистые функции): режим части C
 * генерации и полон ли готовый ответ для запроса с этим режимом.
 */
import {
    KPI_DIGEST_PRESENTATIONS_MODE,
    KPI_DIGEST_PRESENTATIONS_SECTION_STATUS,
    type KpiDigestPresentationsMode,
} from '../constants/digest-presentations-mode.const';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';

/**
 * Режим части C генерации. Нет флага — `now`, как раньше. «Пересчитать»
 * считает её сразу при любом флаге: иначе следующий запрос `now` взял бы
 * из кэша прежнюю, собранную до пересчёта.
 */
export function digestPresentationsModeOf(options: {
    forceRefresh?: boolean;
    presentations?: KpiDigestPresentationsMode;
}): KpiDigestPresentationsMode {
    if (options.forceRefresh === true) return KPI_DIGEST_PRESENTATIONS_MODE.now;
    return options.presentations ?? KPI_DIGEST_PRESENTATIONS_MODE.now;
}

/** Ответ без презентаций: по требованию они не считались (`deferred`). */
export const isDigestPresentationsDeferred = (
    report: KpiDigestReportDto,
): boolean =>
    // Конверт до дайджеста по частям — без sections: презентации в нём есть.
    report.sections?.presentations ===
    KPI_DIGEST_PRESENTATIONS_SECTION_STATUS.deferred;

/**
 * Полон ли готовый ответ для запроса с этим режимом: `onDemand` берёт любой
 * итог, `now` — только с презентациями (посчитанными или со сбоем, но не
 * отложенными).
 */
export const servesDigestPresentationsMode = (
    report: KpiDigestReportDto,
    mode: KpiDigestPresentationsMode,
): boolean =>
    mode === KPI_DIGEST_PRESENTATIONS_MODE.onDemand ||
    !isDigestPresentationsDeferred(report);

/**
 * Итог без презентаций для запроса `now`, пока часть C считается: основа и
 * задачи — те же, раздел презентаций — `pending`.
 */
export const digestDeferredAsPending = (
    report: KpiDigestReportDto,
): KpiDigestReportDto => ({
    ...report,
    sections: {
        ...report.sections,
        presentations: KPI_DIGEST_PRESENTATIONS_SECTION_STATUS.pending,
    },
});
