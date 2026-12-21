/**
 * Подколонки KPI-отчёта (страница «Настройки отчёта», отчёт alfacentr):
 * признаки события «в т. ч. <признак>» (`report_view_tag_columns`) и разрез
 * по типу клиента «бюджет / коммерсы / прочие»
 * (`report_view_client_type_split`). Данные — поля записи списка KPI
 * `tags` (коды признаков) и `client_type` (код «Тип Клиента» на момент
 * события). Здесь — коды подколонок и разбор/запись значений настроек;
 * считает их отчёт kpi-report-sales.
 *
 * Код подколонки — код базового показателя плюс разделитель:
 * `presentation_done__tag__law_forum`, `call_done__ct__state`, у разреза
 * подколонки признака — `call_done__tag__taken_to_work__ct__state`.
 * Разделители с двойным «_» не встречаются в кодах показателей и
 * признаков, поэтому код однозначно разбирается обратно, а ключ своего
 * названия (`ev:<код>`) остаётся по шаблону.
 */

import { PBX_CLIENT_TYPE_CODE } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-client-type.const';
import { isEventTagCode } from './event-tags.const';

/** Разделители кода подколонки. */
export const REPORT_BREAKDOWN_SEPARATORS = {
    tag: '__tag__',
    clientType: '__ct__',
} as const;

/** Корзины (подколонки) типа клиента — коды в коде подколонки после `__ct__`. */
export const REPORT_CLIENT_TYPE_BUCKET = {
    state: PBX_CLIENT_TYPE_CODE.state,
    commerc: PBX_CLIENT_TYPE_CODE.commerc,
    /** Остальные типы и не заданный (разрез по умолчанию). */
    other: 'other',
    /** Тип не задан или неизвестен (настройка «ИП, физлица, адвокаты — в коммерцию»). */
    unset: 'unset',
} as const;
export type ReportClientTypeBucket =
    (typeof REPORT_CLIENT_TYPE_BUCKET)[keyof typeof REPORT_CLIENT_TYPE_BUCKET];

/** Корзины разреза по умолчанию: бюджет, коммерсы, остальное (включая пусто). */
export const REPORT_CLIENT_TYPE_BUCKETS = [
    REPORT_CLIENT_TYPE_BUCKET.state,
    REPORT_CLIENT_TYPE_BUCKET.commerc,
    REPORT_CLIENT_TYPE_BUCKET.other,
] as const;

/** Корзины при «ИП, физлица, адвокаты — в коммерцию»: бюджет, коммерсы, тип не задан. */
export const REPORT_CLIENT_TYPE_BUCKETS_COMMERCE_MERGED = [
    REPORT_CLIENT_TYPE_BUCKET.state,
    REPORT_CLIENT_TYPE_BUCKET.commerc,
    REPORT_CLIENT_TYPE_BUCKET.unset,
] as const;

/** Корзины разреза по настройке портала. */
export const reportClientTypeBuckets = (
    commerceMerged: boolean,
): readonly ReportClientTypeBucket[] =>
    commerceMerged
        ? REPORT_CLIENT_TYPE_BUCKETS_COMMERCE_MERGED
        : REPORT_CLIENT_TYPE_BUCKETS;

/**
 * Коды «Тип Клиента», которые при настройке «в коммерцию» идут в
 * «коммерсы»: Коммерческие, ИП, физлица, адвокаты (`commerc`, `ip`, `fiz`,
 * `layer`). Бюджетники — `state`.
 */
export const REPORT_CLIENT_TYPE_COMMERCE_CODES: readonly string[] = [
    PBX_CLIENT_TYPE_CODE.commerc,
    PBX_CLIENT_TYPE_CODE.ip,
    PBX_CLIENT_TYPE_CODE.fiz,
    PBX_CLIENT_TYPE_CODE.layer,
];

/**
 * Коды колонок автоматических признаков KPI-отчёта (17.12.2026): «Взято в
 * работу» (report_view_taken_to_work) и «На решение»
 * (report_view_sent_to_decision). Это детализация отчёта, как подколонки:
 * в рейтинги не входят, в Excel и объединённом отчёте — колонками.
 */
export const REPORT_TAG_INDICATOR_CODE = {
    takenToWork: 'taken_to_work',
    sentToDecision: 'sent_to_decision',
} as const;
export type ReportTagIndicatorCode =
    (typeof REPORT_TAG_INDICATOR_CODE)[keyof typeof REPORT_TAG_INDICATOR_CODE];

/** Колонка автоматического признака («всего», без корзин разреза). */
export const isReportTagIndicatorCode = (
    code: string,
): code is ReportTagIndicatorCode =>
    (Object.values(REPORT_TAG_INDICATOR_CODE) as readonly string[]).includes(
        code,
    );

/**
 * Корзины колонок «Взято в работу» (настройка report_view_taken_to_work):
 * бюджет и коммерция; запись без типа входит только во «всего».
 */
export const REPORT_TAKEN_TO_WORK_BUCKETS = [
    REPORT_CLIENT_TYPE_BUCKET.state,
    REPORT_CLIENT_TYPE_BUCKET.commerc,
] as const;
export type ReportTakenToWorkBucket =
    (typeof REPORT_TAKEN_TO_WORK_BUCKETS)[number];

/** Подписи корзин колонок «Взято в работу». */
export const REPORT_TAKEN_TO_WORK_BUCKET_NAMES: Readonly<
    Record<ReportTakenToWorkBucket, string>
> = {
    state: 'бюджет',
    commerc: 'коммерсы',
};

/**
 * Типы клиента «коммерция» колонки «Взято в работу» из строки настройки
 * report_view_taken_to_work_commerce_types (коды через запятую): только
 * коды из {@link REPORT_CLIENT_TYPE_COMMERCE_CODES}, без повторов. Пусто,
 * мусор или ни одного годного кода — все четыре (умолчание настройки).
 */
export function parseReportViewCommerceTypes(raw: unknown): string[] {
    const codes =
        typeof raw === 'string'
            ? raw
                  .split(',')
                  .map(code => code.trim())
                  .filter(code =>
                      REPORT_CLIENT_TYPE_COMMERCE_CODES.includes(code),
                  )
            : [];
    return codes.length
        ? [...new Set(codes)]
        : [...REPORT_CLIENT_TYPE_COMMERCE_CODES];
}

/** Подписи корзин в названиях подколонок. */
export const REPORT_CLIENT_TYPE_BUCKET_NAMES: Readonly<
    Record<ReportClientTypeBucket, string>
> = {
    state: 'бюджет',
    commerc: 'коммерсы',
    other: 'прочие',
    unset: 'тип не задан',
};

/**
 * Корзина по коду «Тип Клиента» записи. По умолчанию: `state` и `commerc`
 * — свои, остальные коды (ИП, физлицо, адвокаты) и пусто — «прочие». С
 * настройкой «в коммерцию»: `commerc`, `ip`, `fiz`, `layer` — «коммерсы»,
 * пусто и неизвестный код — «тип не задан».
 */
export function clientTypeBucketOf(
    code: string | null | undefined,
    commerceMerged = false,
): ReportClientTypeBucket {
    if (code === REPORT_CLIENT_TYPE_BUCKET.state) return code;
    if (commerceMerged) {
        return code && REPORT_CLIENT_TYPE_COMMERCE_CODES.includes(code)
            ? REPORT_CLIENT_TYPE_BUCKET.commerc
            : REPORT_CLIENT_TYPE_BUCKET.unset;
    }
    return code === REPORT_CLIENT_TYPE_BUCKET.commerc
        ? code
        : REPORT_CLIENT_TYPE_BUCKET.other;
}

/**
 * Пределы: признаков с подколонками, показателей у признака, разрезов, длина
 * кода показателя (код признака — по каталогу, {@link isEventTagCode}).
 */
export const REPORT_VIEW_BREAKDOWN_LIMITS = {
    tagColumns: 20,
    indicators: 40,
    clientTypeSplit: 60,
    codeLength: 120,
} as const;

/** Код показателя отчёта (в т. ч. подколонки): строчная латиница, цифры и «_». */
export const REPORT_VIEW_COLUMN_CODE_PATTERN = /^[a-z0-9_]+$/;

/** Признак и показатели, у которых нужна подколонка «в т. ч. <признак>». */
export interface ReportViewTagColumn {
    tag: string;
    indicators: string[];
}

export const isReportViewColumnCode = (value: unknown): value is string =>
    typeof value === 'string' &&
    value.length <= REPORT_VIEW_BREAKDOWN_LIMITS.codeLength &&
    REPORT_VIEW_COLUMN_CODE_PATTERN.test(value);

/** Код подколонки признака у показателя. */
export const reportTagColumnCode = (base: string, tag: string): string =>
    `${base}${REPORT_BREAKDOWN_SEPARATORS.tag}${tag}`;

/** Код подколонки типа клиента у показателя (или у подколонки признака). */
export const reportClientTypeColumnCode = (
    base: string,
    bucket: ReportClientTypeBucket,
): string => `${base}${REPORT_BREAKDOWN_SEPARATORS.clientType}${bucket}`;

/** Код — подколонка (признака или типа клиента), а не самостоятельный показатель. */
export const isReportBreakdownColumnCode = (code: string): boolean =>
    code.includes(REPORT_BREAKDOWN_SEPARATORS.tag) ||
    code.includes(REPORT_BREAKDOWN_SEPARATORS.clientType);

const uniqueValid = (
    items: readonly unknown[],
    isValid: (value: unknown) => value is string,
    limit: number,
): string[] => {
    const seen = new Set<string>();
    for (const item of items) {
        const value = typeof item === 'string' ? item.trim() : item;
        if (!isValid(value) || seen.has(value)) continue;
        seen.add(value);
        if (seen.size >= limit) break;
    }
    return [...seen];
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Чистка набора подколонок признаков: признак — по шаблону, показатели —
 * по шаблону и без повторов; один признак дважды — показатели сливаются;
 * признак без показателей не хранится. Порядок признаков сохраняется.
 */
export function normalizeReportViewTagColumns(
    source: readonly unknown[],
): ReportViewTagColumn[] {
    const byTag = new Map<string, unknown[]>();
    for (const entry of source) {
        if (!isPlainObject(entry)) continue;
        const tag =
            typeof entry.tag === 'string' ? entry.tag.trim() : undefined;
        if (!isEventTagCode(tag)) continue;
        if (
            !byTag.has(tag) &&
            byTag.size >= REPORT_VIEW_BREAKDOWN_LIMITS.tagColumns
        ) {
            continue;
        }
        const indicators = Array.isArray(entry.indicators)
            ? (entry.indicators as unknown[])
            : [];
        byTag.set(tag, [...(byTag.get(tag) ?? []), ...indicators]);
    }
    return [...byTag.entries()].flatMap(([tag, raw]) => {
        const indicators = uniqueValid(
            raw,
            isReportViewColumnCode,
            REPORT_VIEW_BREAKDOWN_LIMITS.indicators,
        );
        return indicators.length ? [{ tag, indicators }] : [];
    });
}

/** Подколонки признаков из строки настройки (JSON-массив); пусто и битое — `[]`. */
export function parseReportViewTagColumns(raw: unknown): ReportViewTagColumn[] {
    if (typeof raw !== 'string' || raw.trim() === '') return [];
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }
    return Array.isArray(parsed) ? normalizeReportViewTagColumns(parsed) : [];
}

/** Подколонки признаков → строка настройки; пустой набор — пустая строка. */
export function serializeReportViewTagColumns(
    columns: readonly unknown[],
): string {
    const clean = normalizeReportViewTagColumns(columns);
    return clean.length ? JSON.stringify(clean) : '';
}

/** Показатели с разрезом по типу клиента: коды по шаблону, без повторов. */
export function normalizeReportViewClientTypeSplit(
    items: readonly unknown[],
): string[] {
    return uniqueValid(
        items,
        isReportViewColumnCode,
        REPORT_VIEW_BREAKDOWN_LIMITS.clientTypeSplit,
    );
}

/** Разрез по типу клиента из строки настройки (коды через запятую). */
export function parseReportViewClientTypeSplit(raw: unknown): string[] {
    if (typeof raw !== 'string') return [];
    return normalizeReportViewClientTypeSplit(raw.split(','));
}

/** Разрез по типу клиента → строка настройки (через запятую). */
export function serializeReportViewClientTypeSplit(
    items: readonly unknown[],
): string {
    return normalizeReportViewClientTypeSplit(items).join(',');
}
