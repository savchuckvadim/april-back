/**
 * Детерминированные ключи кэша/jobId KPI-отчёта и статистики звонков.
 *
 * Ключи строятся из НОРМАЛИЗОВАННОГО периода (normalizeReportPeriod):
 * легаси-запрос (DD.MM.YYYY) и каноничный (YYYY-MM-DD) за один и тот же
 * логический период дают ОДИН ключ и ОДИН job — дедупликация сквозная.
 * domain — обязательная часть jobId (изоляция порталов); в ключе кэша
 * domain добавляет сам AppCache.
 *
 * Схема ключа: `{версия}:result:{from}_{to}:{usersKey}[:due2][:dc]` — будущие
 * месячные партиции лягут рядом (`v2:month:…`) без смены схемы. Версии у
 * отчёта (v2) и статистики звонков (v1) свои: пространства AppCache разные,
 * а смена формата одного не должна выбрасывать долгий кэш другого. Хвост
 * `:due2` — отчёт с показателями «К исполнению» (состав колонок другой —
 * ключ другой). Хвост `:dc` — с отдельными колонками звонков по решению,
 * `:to` — с колонкой «Просрочено (задачи)», `:bd<хэш>` — с подколонками
 * признаков и типа клиента (хэш набора: другой набор — другой ключ),
 * `:tw[-коды]` — с колонками «Взято в работу» (коды коммерции — только не
 * по умолчанию), `:sd` — с колонкой «На решение»,
 * `:ds` — портал в режиме хранилища показателей по дням `on` (и у
 * статистики звонков): числа могут быть из хранилища.
 */
import { createHash } from 'node:crypto';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    CALLING_STAT_CACHE_VERSION,
    KPI_REPORT_CACHE_VERSION,
    KPI_REPORT_KEY_TASKS_OVERDUE,
    KPI_REPORT_KEY_VARIANT_BREAKDOWNS,
    KPI_REPORT_KEY_VARIANT_DECISION_CALLS,
    KPI_REPORT_KEY_VARIANT_DUE,
    KPI_REPORT_KEY_VARIANT_SENT_TO_DECISION,
    KPI_REPORT_KEY_VARIANT_TAKEN_TO_WORK,
    KPI_REPORT_KEY_VARIANT_TASKS_OVERDUE,
    REPORT_KEY_VARIANT_DAY_STORE,
} from '../constants/report-queue.const';
import { REPORT_CLIENT_TYPE_COMMERCE_CODES } from '@lib/portal-lib/store/app-settings';
import {
    hasReportBreakdowns,
    resolveReportViewOptions,
    type ReportViewOptions,
} from '../lib/report-view-options';

/** Числовые userId: мусор отброшен, дедуп, сортировка; пусто → 'all'. */
export const buildReportUsersKey = (
    ids: readonly (string | number | null | undefined)[],
): string => {
    const normalized = [
        ...new Set(
            ids
                .map(id => Number(String(id ?? '').trim()))
                .filter(id => Number.isFinite(id) && id > 0),
        ),
    ].sort((a, b) => a - b);
    return normalized.length ? normalized.join('_') : 'all';
};

/** Варианты расчёта KPI-отчёта, меняющие состав колонок (часть ключа). */
export type KpiReportKeyVariant = ReportViewOptions;

/** Длина хэша набора подколонок в ключе (hex). */
const BREAKDOWNS_HASH_LENGTH = 12;

/**
 * Хвост подколонок: `:bd` и хэш очищенного набора (признаки с названиями —
 * название входит в заголовок колонки — и разрез, с флагом «ИП, физлица,
 * адвокаты — в коммерцию» только когда он включён: прежние ключи не
 * меняются); набора нет — пусто.
 */
const breakdownsSuffix = (variant: KpiReportKeyVariant): string => {
    if (!hasReportBreakdowns(variant)) return '';
    const { tagColumns, clientTypeSplit, clientTypeCommerceMerge } =
        resolveReportViewOptions(variant);
    const hash = createHash('sha1')
        .update(
            JSON.stringify({
                tagColumns,
                clientTypeSplit,
                ...(clientTypeCommerceMerge ? { clientTypeCommerceMerge } : {}),
            }),
        )
        .digest('hex')
        .slice(0, BREAKDOWNS_HASH_LENGTH);
    return `:${KPI_REPORT_KEY_VARIANT_BREAKDOWNS}${hash}`;
};

/**
 * Хвост колонок автоматических признаков: `:tw` (коммерция не по умолчанию
 * — `:tw-<коды>`) и `:sd`; выключены — пусто, прежние ключи не меняются.
 */
const tagIndicatorsSuffix = (variant: KpiReportKeyVariant): string => {
    const {
        takenToWorkEnabled,
        sentToDecisionEnabled,
        takenToWorkCommerceTypes,
    } = resolveReportViewOptions(variant);
    const commerce = takenToWorkCommerceTypes.join('-');
    const isDefault = commerce === REPORT_CLIENT_TYPE_COMMERCE_CODES.join('-');
    return (
        (takenToWorkEnabled
            ? `:${KPI_REPORT_KEY_VARIANT_TAKEN_TO_WORK}` +
              (isDefault ? '' : `-${commerce}`)
            : '') +
        (sentToDecisionEnabled
            ? `:${KPI_REPORT_KEY_VARIANT_SENT_TO_DECISION}`
            : '')
    );
};

/** Хвост ключа: включённые варианты в постоянном порядке; нет — пусто. */
const variantSuffix = (variant?: KpiReportKeyVariant): string =>
    (variant?.dueEnabled ? `:${KPI_REPORT_KEY_VARIANT_DUE}` : '') +
    (variant?.decisionCallsEnabled
        ? `:${KPI_REPORT_KEY_VARIANT_DECISION_CALLS}`
        : '') +
    (variant?.tasksOverdueEnabled
        ? `:${KPI_REPORT_KEY_VARIANT_TASKS_OVERDUE}`
        : '') +
    (variant ? breakdownsSuffix(variant) + tagIndicatorsSuffix(variant) : '');

/** Хвост режима хранилища `on`; иначе пусто (ключи прежние). */
const dayStoreSuffix = (dayStore: boolean): string =>
    dayStore ? `:${REPORT_KEY_VARIANT_DAY_STORE}` : '';

const buildResultKey = (
    version: string,
    fromIso: IsoDate,
    toIsoInclusive: IsoDate,
    usersKey: string,
): string => `${version}:result:${fromIso}_${toIsoInclusive}:${usersKey}`;

export const buildKpiReportResultKey = (
    fromIso: IsoDate,
    toIsoInclusive: IsoDate,
    usersKey: string,
    variant?: KpiReportKeyVariant,
    dayStore = false,
): string =>
    buildResultKey(
        KPI_REPORT_CACHE_VERSION,
        fromIso,
        toIsoInclusive,
        usersKey,
    ) +
    variantSuffix(variant) +
    dayStoreSuffix(dayStore);

/**
 * «Просрочено (задачи)» закрытого периода — отдельно от конверта отчёта
 * (у конверта свои правила TTL): период, выборка, группа обзвона портала
 * (сменили группу — другой ключ).
 */
export const buildKpiTasksOverdueKey = (
    fromIso: IsoDate,
    toIsoInclusive: IsoDate,
    usersKey: string,
    groupId: number,
): string =>
    `${KPI_REPORT_CACHE_VERSION}:${KPI_REPORT_KEY_TASKS_OVERDUE}:` +
    `${fromIso}_${toIsoInclusive}:${usersKey}:g${groupId}`;

export const buildCallingStatResultKey = (
    fromIso: IsoDate,
    toIsoInclusive: IsoDate,
    usersKey: string,
    dayStore = false,
): string =>
    buildResultKey(
        CALLING_STAT_CACHE_VERSION,
        fromIso,
        toIsoInclusive,
        usersKey,
    ) + dayStoreSuffix(dayStore);

export const buildKpiReportJobId = (
    domain: string,
    fromIso: IsoDate,
    toIsoInclusive: IsoDate,
    usersKey: string,
    variant?: KpiReportKeyVariant,
    dayStore = false,
): string =>
    `kpi-report:${KPI_REPORT_CACHE_VERSION}:${domain}:${fromIso}_${toIsoInclusive}:${usersKey}` +
    variantSuffix(variant) +
    dayStoreSuffix(dayStore);

export const buildCallingStatJobId = (
    domain: string,
    fromIso: IsoDate,
    toIsoInclusive: IsoDate,
    usersKey: string,
    dayStore = false,
): string =>
    `calling-stat:${CALLING_STAT_CACHE_VERSION}:${domain}:${fromIso}_${toIsoInclusive}:${usersKey}` +
    dayStoreSuffix(dayStore);

/**
 * Эхо-ключ запроса для фронта: `${from}|${to}|${usersKey}` — формат
 * finance/airtime-слайсов (отсев устаревших ответов и WS-событий).
 */
export const buildReportRequestKey = (
    fromIso: IsoDate,
    toIsoInclusive: IsoDate,
    usersKey: string,
): string => `${fromIso}|${toIsoInclusive}|${usersKey}`;
