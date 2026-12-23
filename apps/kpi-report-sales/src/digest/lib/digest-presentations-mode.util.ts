/**
 * Презентации дайджеста по требованию (чистые функции): режим части C
 * генерации и полон ли готовый ответ для запроса с этим режимом.
 */
import {
    KPI_DIGEST_PRESENTATIONS_MODE,
    KPI_DIGEST_PRESENTATIONS_SECTION_STATUS,
    type KpiDigestPresentationsMode,
} from '../constants/digest-presentations-mode.const';
import { KPI_DIGEST_BUILD_MARGIN_MS } from '../constants/digest-refresh.const';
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
 * Часть C дня могла появиться в кэше после итога без неё (фон готовой копии,
 * расчёт `now` другой выборки) — запросу `onDemand` такой итог уже не полный.
 * Метка партиции (`builtAt`) — начало сборки, поэтому сравнение с запасом на
 * её длительность (KPI_DIGEST_BUILD_MARGIN_MS): сборка, начатая до итога, а
 * записанная после, тоже считается. Партиция старше — для того расчёта она
 * была уже несвежей (порог свежести всегда старше запаса), повторный расчёт
 * дал бы тот же итог: нет. Нет партиции или даты не читаются — нет.
 */
export const isDigestPresentationsBuiltSince = (
    report: Pick<KpiDigestReportDto, 'generatedAt'>,
    partition: { builtAt?: unknown } | null,
): boolean => {
    if (typeof partition?.builtAt !== 'string') return false;
    const builtAt = Date.parse(partition.builtAt);
    const generatedAt = Date.parse(report.generatedAt);
    return (
        Number.isFinite(builtAt) &&
        Number.isFinite(generatedAt) &&
        builtAt > generatedAt - KPI_DIGEST_BUILD_MARGIN_MS
    );
};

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
