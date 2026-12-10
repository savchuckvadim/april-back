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

/** Разделители кода подколонки. */
export const REPORT_BREAKDOWN_SEPARATORS = {
    tag: '__tag__',
    clientType: '__ct__',
} as const;

/** Корзины типа клиента: бюджет, коммерсы, остальное (включая пусто). */
export const REPORT_CLIENT_TYPE_BUCKETS = [
    'state',
    'commerc',
    'other',
] as const;
export type ReportClientTypeBucket =
    (typeof REPORT_CLIENT_TYPE_BUCKETS)[number];

/** Подписи корзин в названиях подколонок. */
export const REPORT_CLIENT_TYPE_BUCKET_NAMES: Readonly<
    Record<ReportClientTypeBucket, string>
> = {
    state: 'бюджет',
    commerc: 'коммерсы',
    other: 'прочие',
};

/**
 * Корзина по коду «Тип Клиента» записи: `state` и `commerc` — свои,
 * остальные коды (ИП, физлицо, адвокаты) и пусто — «прочие».
 */
export function clientTypeBucketOf(
    code: string | null | undefined,
): ReportClientTypeBucket {
    if (code === 'state' || code === 'commerc') return code;
    return 'other';
}

/** Признак, который ставит сервер: менеджер взял клиента в работу (ХО, лид). */
export const EVENT_TAG_TAKEN_TO_WORK = 'taken_to_work' as const;

/**
 * Названия признаков, которые есть всегда, даже без каталога портала
 * (автоматические признаки сервера). Каталог портала перекрывает.
 * ДУБЛИРУЕТ `AUTO_EVENT_TAGS` (lib/event-tags.const.ts) из ветки
 * feature/alfacentr-report-ui — свести при слиянии (как и разбор
 * `event_tags` ниже — с их парсером каталога).
 */
export const REPORT_VIEW_BUILTIN_TAG_TITLES: Readonly<Record<string, string>> =
    {
        [EVENT_TAG_TAKEN_TO_WORK]: 'Взят в работу',
    };

/**
 * Код настройки event-sales с каталогом признаков портала
 * (`[{ code, title, types, prefill? }]`). Отчёт читает из него только
 * названия признаков.
 */
export const EVENT_TAGS_SETTING_CODE = 'event_tags' as const;

/** Пределы: признаков с подколонками, показателей у признака, разрезов, длина кода. */
export const REPORT_VIEW_BREAKDOWN_LIMITS = {
    tagColumns: 20,
    indicators: 40,
    clientTypeSplit: 60,
    codeLength: 120,
} as const;

/** Код признака: строчная латиница и цифры, слова через одиночный «_». */
export const REPORT_VIEW_TAG_CODE_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/** Код показателя отчёта (в т. ч. подколонки): строчная латиница, цифры и «_». */
export const REPORT_VIEW_COLUMN_CODE_PATTERN = /^[a-z0-9_]+$/;

/** Признак и показатели, у которых нужна подколонка «в т. ч. <признак>». */
export interface ReportViewTagColumn {
    tag: string;
    indicators: string[];
}

export const isReportViewTagCode = (value: unknown): value is string =>
    typeof value === 'string' &&
    value.length <= REPORT_VIEW_BREAKDOWN_LIMITS.codeLength &&
    REPORT_VIEW_TAG_CODE_PATTERN.test(value);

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
        if (!isReportViewTagCode(tag)) continue;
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

/**
 * Названия признаков из каталога event-sales (`event_tags`, JSON-массив
 * `{ code, title, … }`): код → название. Пусто, битый JSON и записи без
 * кода или названия — пропускаются; встроенные названия — под каталогом.
 */
export function parseEventTagTitles(raw: unknown): Record<string, string> {
    const titles: Record<string, string> = {
        ...REPORT_VIEW_BUILTIN_TAG_TITLES,
    };
    if (typeof raw !== 'string' || raw.trim() === '') return titles;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return titles;
    }
    if (!Array.isArray(parsed)) return titles;
    for (const entry of parsed) {
        if (!isPlainObject(entry)) continue;
        const code = typeof entry.code === 'string' ? entry.code.trim() : '';
        const title = typeof entry.title === 'string' ? entry.title.trim() : '';
        if (isReportViewTagCode(code) && title) titles[code] = title;
    }
    return titles;
}
