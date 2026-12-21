/**
 * Признаки событий (теги) — каталог портала, настройка event-sales
 * `event_tags` (задача «Отчёт alfacentr», 10.12.2026).
 *
 * Признак фиксируется на событии: в записи KPI и «ОП История» (поле
 * `tags`) лежат только КОДЫ, названия живут здесь — переименование
 * признака старых записей не ломает. Пример записи каталога:
 * `{"code":"law_forum","title":"Юрфорум","types":["presentation"],
 * "prefill":{"entity":"company","field":"UF_CRM_1700000000"}}`.
 *
 * Автоматические признаки ставит сервер — в каталог портала их не пишут,
 * в форме отчёта они не показываются ({@link AUTO_EVENT_TAGS}).
 *
 * Источники продажи (21.12.2026) — записи того же каталога с
 * `"group":"sale_source"` ({@link EVENT_TAG_GROUP}): при продаже менеджер
 * выбирает ровно один, например
 * `{"code":"sale_src_xo","title":"ХО","types":[],"group":"sale_source"}`.
 */

/** Коды автоматических признаков: ставит сервер, менеджер не отмечает. */
export const AUTO_EVENT_TAG_CODE = {
    /**
     * Клиент взят в работу: результативный отчёт по холодной работе с
     * планом, «Взять в работу» по лиду, либо результативный отчёт с планом
     * по компании, новой для менеджера (прежний ответственный другой, была
     * в отказе или долго без записей).
     */
    takenToWork: 'taken_to_work',
    /**
     * Клиент ушёл на решение: первый «Звонок по решению», назначенный
     * менеджером по сделке с момента её последней «Доработки».
     */
    sentToDecision: 'sent_to_decision',
} as const;

export type AutoEventTagCode =
    (typeof AUTO_EVENT_TAG_CODE)[keyof typeof AUTO_EVENT_TAG_CODE];

/** Автоматические признаки с названиями — для отчёта и подписей колонок. */
export const AUTO_EVENT_TAGS: ReadonlyArray<{
    code: AutoEventTagCode;
    title: string;
}> = [
    { code: AUTO_EVENT_TAG_CODE.takenToWork, title: 'Взят в работу' },
    { code: AUTO_EVENT_TAG_CODE.sentToDecision, title: 'На решение' },
];

export const isAutoEventTagCode = (code: string): code is AutoEventTagCode =>
    AUTO_EVENT_TAGS.some(tag => tag.code === code);

/** Сущности, из полей которых признак предзаполняется в форме. */
export const EVENT_TAG_PREFILL_ENTITIES = ['company'] as const;
export type EventTagPrefillEntity = (typeof EVENT_TAG_PREFILL_ENTITIES)[number];

/** Предзаполнение признака в форме отчёта по полю сущности Битрикса. */
export interface EventTagPrefill {
    entity: EventTagPrefillEntity;
    /** Имя поля Битрикса (`UF_CRM_…`). */
    field: string;
    /**
     * Значения поля, при которых признак отмечается (id варианта списка,
     * текст). Пусто — любое непустое значение, кроме «нет»-значений.
     */
    truthy?: string[];
}

/**
 * Группы записей каталога (21.12.2026). Без группы — обычный признак
 * события (мультивыбор, по типам событий). «Источник продажи» — выбор
 * РОВНО ОДНОГО варианта при отчёте о продаже: код пишется только в
 * финальную запись «Продажа» и в поле основной сделки; `types` у
 * источника не действуют (всегда пусто).
 */
export const EVENT_TAG_GROUP = {
    saleSource: 'sale_source',
} as const;

export type EventTagGroup =
    (typeof EVENT_TAG_GROUP)[keyof typeof EVENT_TAG_GROUP];

/** Все группы — для разбора и `@IsIn`. */
export const EVENT_TAG_GROUPS: readonly EventTagGroup[] =
    Object.values(EVENT_TAG_GROUP);

/** Запись каталога признаков портала. */
export interface EventTagDefinition {
    /** Код признака: строчная латиница, цифры и «_». Пишется в записи. */
    code: string;
    /** Название — в форме отчёта и в колонках KPI. */
    title: string;
    /** Коды типов событий отчёта (`presentation`, `xo`, …); пусто — все. */
    types: string[];
    /** Группа записи ({@link EVENT_TAG_GROUP}); нет — обычный признак. */
    group?: EventTagGroup;
    prefill?: EventTagPrefill;
}

/**
 * Пределы каталога: `entries` — обычных признаков, `saleSources` —
 * источников продажи (свой предел: источники не съедают места признаков).
 */
export const EVENT_TAG_LIMITS = {
    entries: 30,
    saleSources: 10,
    codeLength: 40,
    titleLength: 60,
} as const;

/** Кодов в отчёте не больше: все признаки и один источник продажи. */
export const EVENT_REPORT_TAGS_MAX =
    EVENT_TAG_LIMITS.entries + EVENT_TAG_LIMITS.saleSources;

/**
 * Код признака: с буквы, строчная латиница и цифры, слова через одиночный
 * «_» (без «__» и «_» на конце — «__» занят разделителями подколонок
 * отчёта KPI). Один шаблон на каталог, запись и отчёт; длина — ещё и
 * {@link EVENT_TAG_LIMITS}.codeLength ({@link isEventTagCode}).
 */
export const EVENT_TAG_CODE_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/** Годный код признака: по {@link EVENT_TAG_CODE_PATTERN} и не длиннее предела. */
export const isEventTagCode = (value: unknown): value is string =>
    typeof value === 'string' &&
    value.length <= EVENT_TAG_LIMITS.codeLength &&
    EVENT_TAG_CODE_PATTERN.test(value);
/** Код типа события в каталоге: латиница (`presentation`, `xoRequest`). */
const EVENT_TYPE_CODE_PATTERN = /^[A-Za-z]+$/;
/** Имя пользовательского поля Битрикса. */
const UF_FIELD_PATTERN = /^UF_[A-Z0-9_]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const toStringList = (raw: unknown, pattern?: RegExp): string[] =>
    Array.isArray(raw)
        ? [
              ...new Set(
                  raw
                      .filter((item): item is string | number =>
                          ['string', 'number'].includes(typeof item),
                      )
                      .map(item => String(item).trim())
                      .filter(item => item && (!pattern || pattern.test(item))),
              ),
          ]
        : [];

const parsePrefill = (raw: unknown): EventTagPrefill | undefined => {
    if (!isRecord(raw)) return undefined;
    const entity = EVENT_TAG_PREFILL_ENTITIES.find(item => item === raw.entity);
    const field = typeof raw.field === 'string' ? raw.field.trim() : '';
    if (!entity || !UF_FIELD_PATTERN.test(field)) return undefined;
    const truthy = toStringList(raw.truthy);
    return truthy.length ? { entity, field, truthy } : { entity, field };
};

/**
 * Группа записи: нет (`undefined`, `null`, пустая строка) — обычный
 * признак; известная — она; неизвестная — `false`, запись отбрасывается
 * (иначе опечатка в группе превратила бы источник в обычный признак).
 */
const parseGroup = (raw: unknown): EventTagGroup | undefined | false => {
    if (raw === undefined || raw === null || raw === '') return undefined;
    return EVENT_TAG_GROUPS.find(group => group === raw) ?? false;
};

const parseDefinition = (raw: unknown): EventTagDefinition | null => {
    if (!isRecord(raw)) return null;
    const code = typeof raw.code === 'string' ? raw.code.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const group = parseGroup(raw.group);
    if (
        !isEventTagCode(code) ||
        isAutoEventTagCode(code) ||
        !title ||
        title.length > EVENT_TAG_LIMITS.titleLength ||
        group === false
    ) {
        return null;
    }
    const prefill = parsePrefill(raw.prefill);
    // У источника продажи типы не действуют — он только на финале продажи.
    const types = group ? [] : toStringList(raw.types, EVENT_TYPE_CODE_PATTERN);
    return {
        code,
        title,
        types,
        ...(group ? { group } : {}),
        ...(prefill ? { prefill } : {}),
    };
};

/** Предел записей своей группы: признаки и источники считаются отдельно. */
const groupLimit = (tag: EventTagDefinition): number =>
    tag.group === EVENT_TAG_GROUP.saleSource
        ? EVENT_TAG_LIMITS.saleSources
        : EVENT_TAG_LIMITS.entries;

/**
 * Каталог признаков из значения настройки (JSON-строка из админки или уже
 * разобранный массив). Не падает на мусоре: битый JSON — пустой каталог,
 * негодная запись, повтор кода, автоматический код, неизвестная группа и
 * запись сверх предела своей группы отбрасываются. Порядок — как в
 * настройке (первый источник продажи — первый по порядку каталога).
 */
export function parseEventTags(raw: unknown): EventTagDefinition[] {
    let value: unknown = raw;
    if (typeof raw === 'string') {
        if (!raw.trim()) return [];
        try {
            value = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    const out: EventTagDefinition[] = [];
    for (const item of value) {
        const tag = parseDefinition(item);
        if (!tag || seen.has(tag.code)) continue;
        const groupKey = tag.group ?? '';
        const count = counts.get(groupKey) ?? 0;
        if (count >= groupLimit(tag)) continue;
        counts.set(groupKey, count + 1);
        seen.add(tag.code);
        out.push(tag);
    }
    return out;
}

/** Признак действует для типа события: пустой список типов — для всех. */
export const eventTagAppliesTo = (
    tag: EventTagDefinition,
    eventType: string | null | undefined,
): boolean =>
    tag.types.length === 0 || (!!eventType && tag.types.includes(eventType));

/** Запись каталога — источник продажи ({@link EVENT_TAG_GROUP}.saleSource). */
export const isSaleSourceTag = (tag: EventTagDefinition): boolean =>
    tag.group === EVENT_TAG_GROUP.saleSource;

/** Обычные признаки события (без группы): мультивыбор по типам событий. */
export const eventSignTags = (
    catalog: readonly EventTagDefinition[],
): EventTagDefinition[] => catalog.filter(tag => !tag.group);

/** Источники продажи каталога — в порядке настройки. */
export const saleSourceTags = (
    catalog: readonly EventTagDefinition[],
): EventTagDefinition[] => catalog.filter(isSaleSourceTag);

/** Источник продажи из отмеченных кодов отчёта. */
export interface SaleSourcePick {
    /** Код источника; null — ни один источник каталога не отмечен. */
    readonly code: string | null;
    /** Лишние отмеченные источники (выбор — ровно один), по порядку каталога. */
    readonly dropped: readonly string[];
}

/**
 * Источник продажи среди отмеченных кодов: первый ПО ПОРЯДКУ КАТАЛОГА,
 * остальные источники — в `dropped` (для предупреждения). Коды вне каталога
 * и обычные признаки не учитываются.
 */
export function pickSaleSource(
    chosen: readonly string[] | undefined,
    catalog: readonly EventTagDefinition[],
): SaleSourcePick {
    const marked = new Set(chosen ?? []);
    const [code = null, ...dropped] = saleSourceTags(catalog)
        .filter(tag => marked.has(tag.code))
        .map(tag => tag.code);
    return { code, dropped };
}

/**
 * Названия признаков портала: код → название. Автоматические — из
 * {@link AUTO_EVENT_TAGS} (есть всегда), остальные — из каталога
 * (`event_tags`, разбор {@link parseEventTags}; источники продажи — тоже);
 * мусор — только автоматические.
 */
export function eventTagTitles(raw: unknown): Record<string, string> {
    const titles: Record<string, string> = {};
    for (const tag of AUTO_EVENT_TAGS) titles[tag.code] = tag.title;
    for (const tag of parseEventTags(raw)) titles[tag.code] = tag.title;
    return titles;
}
