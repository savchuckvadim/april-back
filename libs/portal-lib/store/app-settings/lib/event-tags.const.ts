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
 * Источник продажи (21.12.2026) — запись каталога с псевдотипом `sale` в
 * `types` ({@link EVENT_TAG_SALE_TYPE}). Признак может быть и признаком
 * события, и источником: `{"code":"law_forum","title":"Юрфорум",
 * "types":["presentation","sale"]}`; только источник —
 * `{"code":"sale_src_xo","title":"ХО","types":["sale"]}`.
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

/** Запись каталога признаков портала. */
export interface EventTagDefinition {
    /** Код признака: строчная латиница, цифры и «_». Пишется в записи. */
    code: string;
    /** Название — в форме отчёта и в колонках KPI. */
    title: string;
    /**
     * Коды типов событий отчёта (`presentation`, `xo`, …); пусто — все.
     * `sale` — ещё и источник продажи ({@link EVENT_TAG_SALE_TYPE}).
     */
    types: string[];
    prefill?: EventTagPrefill;
}

/** Пределы каталога. */
export const EVENT_TAG_LIMITS = {
    entries: 30,
    codeLength: 40,
    titleLength: 60,
} as const;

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

const parseDefinition = (raw: unknown): EventTagDefinition | null => {
    if (!isRecord(raw)) return null;
    const code = typeof raw.code === 'string' ? raw.code.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (
        !isEventTagCode(code) ||
        isAutoEventTagCode(code) ||
        !title ||
        title.length > EVENT_TAG_LIMITS.titleLength
    ) {
        return null;
    }
    const prefill = parsePrefill(raw.prefill);
    const types = toStringList(raw.types, EVENT_TYPE_CODE_PATTERN);
    return prefill ? { code, title, types, prefill } : { code, title, types };
};

/**
 * Каталог признаков из значения настройки (JSON-строка из админки или уже
 * разобранный массив). Не падает на мусоре: битый JSON — пустой каталог,
 * негодная запись, повтор кода и автоматический код отбрасываются.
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
    const out: EventTagDefinition[] = [];
    for (const item of value) {
        const tag = parseDefinition(item);
        if (!tag || seen.has(tag.code)) continue;
        seen.add(tag.code);
        out.push(tag);
        if (out.length >= EVENT_TAG_LIMITS.entries) break;
    }
    return out;
}

/**
 * Псевдотип события «продажа»: запись с ним в `types` — источник продажи
 * (менеджер выбирает при отчёте о продаже один или несколько). Ни с одним
 * типом отчёта не совпадает, поэтому {@link eventTagAppliesTo} никогда не
 * ставит «чистый» источник на звонок, презентацию или план.
 */
export const EVENT_TAG_SALE_TYPE = 'sale' as const;

/** Источник продажи: в `types` есть {@link EVENT_TAG_SALE_TYPE}. */
export const isSaleSourceTag = (tag: EventTagDefinition): boolean =>
    tag.types.includes(EVENT_TAG_SALE_TYPE);

/**
 * Признак события (чип в форме отчёта): `types` пусты (все события) или
 * в них есть настоящий тип события, кроме `sale`.
 */
export const isEventSignTag = (tag: EventTagDefinition): boolean =>
    tag.types.length === 0 ||
    tag.types.some(type => type !== EVENT_TAG_SALE_TYPE);

/** Признаки события каталога — в порядке настройки. */
export const eventSignTags = (
    catalog: readonly EventTagDefinition[],
): EventTagDefinition[] => catalog.filter(isEventSignTag);

/** Источники продажи каталога — в порядке настройки. */
export const saleSourceTags = (
    catalog: readonly EventTagDefinition[],
): EventTagDefinition[] => catalog.filter(isSaleSourceTag);

/**
 * Коды, присланные клиентом (`sale.sources` и т. п.), → список строк:
 * только массив строк; не массив, null, числа и объекты в массиве — мимо.
 * Вложенный DTO отчёта сервер не проверяет (у `sale` нет
 * @ValidateNested), поэтому всё, что читает присланные коды, идёт через
 * этот разбор.
 */
export function toTagCodes(raw: unknown): string[] {
    return Array.isArray(raw)
        ? raw.filter((code): code is string => typeof code === 'string')
        : [];
}

/** Присланы не списком строк (не массив или в массиве не строки). */
export const isMalformedTagCodes = (raw: unknown): boolean =>
    raw !== undefined &&
    raw !== null &&
    (!Array.isArray(raw) || raw.some(code => typeof code !== 'string'));

/**
 * Выбранные источники продажи: коды источников каталога в ПОРЯДКЕ
 * КАТАЛОГА, без повторов. Коды вне каталога, не-источники и мусор
 * отбрасываются ({@link droppedSaleSources}, {@link toTagCodes}).
 */
export function pickSaleSources(
    catalog: readonly EventTagDefinition[],
    chosen: unknown,
): string[] {
    const marked = new Set(toTagCodes(chosen));
    return saleSourceTags(catalog)
        .filter(tag => marked.has(tag.code))
        .map(tag => tag.code);
}

/** Присланные «источники», которых нет среди источников каталога — для журнала. */
export function droppedSaleSources(
    catalog: readonly EventTagDefinition[],
    chosen: unknown,
): string[] {
    const sources = new Set(saleSourceTags(catalog).map(tag => tag.code));
    return [...new Set(toTagCodes(chosen))].filter(code => !sources.has(code));
}

/** Признак действует для типа события: пустой список типов — для всех. */
export const eventTagAppliesTo = (
    tag: EventTagDefinition,
    eventType: string | null | undefined,
): boolean =>
    tag.types.length === 0 || (!!eventType && tag.types.includes(eventType));

/**
 * Названия признаков портала: код → название. Автоматические — из
 * {@link AUTO_EVENT_TAGS} (есть всегда), остальные — из каталога
 * (`event_tags`, разбор {@link parseEventTags}); мусор — только автоматические.
 */
export function eventTagTitles(raw: unknown): Record<string, string> {
    const titles: Record<string, string> = {};
    for (const tag of AUTO_EVENT_TAGS) titles[tag.code] = tag.title;
    for (const tag of parseEventTags(raw)) titles[tag.code] = tag.title;
    return titles;
}
