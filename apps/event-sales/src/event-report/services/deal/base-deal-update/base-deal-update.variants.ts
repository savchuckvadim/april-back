import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { IBXDeal } from '@/modules/bitrix';
import { BaseDealUpdate } from './base-deal-update.types';
import { fromBatchSafeText } from './batch-safe-text.util';

/**
 * Варианты записи основной сделки — от полного к минимальному.
 *
 * Почему так (навык bitrix-field-limits, проверено на gsv 17.12.2026):
 * пользовательские поля сделки — колонки одной строки базы, и каждое
 * текстовое значение длиннее ~768 байт (~380 русских символов) занимает в
 * ней 768 байт независимо от длины. Строка переполняется ЧИСЛОМ длинных
 * полей (поля конструктора, история, комментарии и до 14 полей анкеты), а не
 * объёмом. Ужатие до 350 символов почти ничего не даёт (700 байт против
 * 768), помогает только короткое значение либо отказ от поля.
 *
 *  1. Полностью.
 *  2. Анкета кратко: ответы длиннее {@link BASE_DEAL_SURVEY_PREVIEW_CHARS}
 *     символов — начало и пометка; полный текст уходит в ленту сделки (он же
 *     есть в сделке и элементе презентации).
 *  3. Без длинных текстов: прочие значения длиннее
 *     {@link BASE_DEAL_LONG_VALUE_BYTES} байт (история, комментарии) не
 *     пишутся — в сделке остаются прежние, запись есть в «ОП История» и ленте.
 *  4. Только стадия и короткие поля (даты, списки, числа).
 *
 * Вариант, ничем не отличающийся от предыдущего, не добавляется.
 */
export const BASE_DEAL_UPDATE_VARIANT = {
    full: 'full',
    surveyPreview: 'survey-preview',
    noLongTexts: 'no-long-texts',
    minimal: 'minimal',
} as const;

export type BaseDealUpdateVariantLabel =
    (typeof BASE_DEAL_UPDATE_VARIANT)[keyof typeof BASE_DEAL_UPDATE_VARIANT];

/** Сколько символов ответа анкеты остаётся в поле сделки при нехватке места. */
export const BASE_DEAL_SURVEY_PREVIEW_CHARS = 100;

export const BASE_DEAL_SURVEY_PREVIEW_SUFFIX = '… (полностью — в ленте сделки)';

/** Значение длиннее — «длинное»: в строке сделки оно стоит 768 байт. */
export const BASE_DEAL_LONG_VALUE_BYTES = 700;

/** Короткое значение минимального варианта: даты, id, элементы списков. */
export const BASE_DEAL_SHORT_VALUE_BYTES = 64;

/** Ответ анкеты, не записанный в поле целиком: полный текст — в ленту. */
export interface BaseDealSurveyOverflow {
    title: string;
    text: string;
}

export interface BaseDealUpdateVariant {
    label: BaseDealUpdateVariantLabel;
    fields: Partial<IBXDeal>;
    /** Ключи, не записанные этим вариантом: в сделке остаются прежние значения. */
    dropped: string[];
    /** Ответы анкеты, ушедшие в поле не полностью либо не ушедшие вовсе. */
    surveyOverflow: BaseDealSurveyOverflow[];
}

type DealValue = IBXDeal[string];

/** Сколько байт значение займёт в строке сделки (текст без batch-экранирования). */
export const dealValueBytes = (value: DealValue): number => {
    if (value === undefined || value === null) return 0;
    if (typeof value === 'string') {
        return Buffer.byteLength(fromBatchSafeText(value), 'utf8');
    }
    if (Array.isArray(value)) {
        // Множественное поле хранится одной сериализованной строкой:
        // значения плюс служебная разметка на каждый элемент.
        return (value as Array<string | number>).reduce<number>(
            (sum, item) => sum + dealValueBytes(item) + 12,
            0,
        );
    }
    return String(value).length;
};

const isUserField = (key: string): boolean => key.startsWith('UF_');

const withoutKeys = (
    fields: Partial<IBXDeal>,
    keys: readonly string[],
): Partial<IBXDeal> =>
    Object.fromEntries(
        Object.entries(fields).filter(([key]) => !keys.includes(key)),
    ) as Partial<IBXDeal>;

const surveyPreview = (value: string): string | null => {
    const chars = Array.from(fromBatchSafeText(value));
    if (chars.length <= BASE_DEAL_SURVEY_PREVIEW_CHARS) return null;
    const head = chars.slice(0, BASE_DEAL_SURVEY_PREVIEW_CHARS).join('');
    return toBatchSafeText(
        `${head.trimEnd()}${BASE_DEAL_SURVEY_PREVIEW_SUFFIX}`,
    );
};

/** Ответы анкеты, которые вариант записывает не так, как полный. */
const surveyOverflowOf = (
    update: BaseDealUpdate,
    fields: Partial<IBXDeal>,
): BaseDealSurveyOverflow[] =>
    update.survey.flatMap(({ key, title }) => {
        const full = update.fields[key];
        if (typeof full !== 'string' || fields[key] === full) return [];
        const text = fromBatchSafeText(full).trim();
        return text ? [{ title, text }] : [];
    });

export const buildBaseDealUpdateVariants = (
    update: BaseDealUpdate,
): BaseDealUpdateVariant[] => {
    const variants: BaseDealUpdateVariant[] = [
        {
            label: BASE_DEAL_UPDATE_VARIANT.full,
            fields: update.fields,
            dropped: [],
            surveyOverflow: [],
        },
    ];
    const push = (
        label: BaseDealUpdateVariantLabel,
        fields: Partial<IBXDeal>,
        dropped: string[],
    ): void => {
        variants.push({
            label,
            fields,
            dropped,
            surveyOverflow: surveyOverflowOf(update, fields),
        });
    };

    // 2. Анкета кратко.
    const previewed: Partial<IBXDeal> = { ...update.fields };
    let trimmed = false;
    for (const { key } of update.survey) {
        const value = previewed[key];
        const preview = typeof value === 'string' ? surveyPreview(value) : null;
        if (preview === null) continue;
        previewed[key] = preview;
        trimmed = true;
    }
    if (trimmed) push(BASE_DEAL_UPDATE_VARIANT.surveyPreview, previewed, []);

    // 3. Без длинных текстов.
    const longKeys = Object.keys(previewed).filter(
        key =>
            isUserField(key) &&
            dealValueBytes(previewed[key]) > BASE_DEAL_LONG_VALUE_BYTES,
    );
    const noLong = withoutKeys(previewed, longKeys);
    if (longKeys.length) {
        push(BASE_DEAL_UPDATE_VARIANT.noLongTexts, noLong, longKeys);
    }

    // 4. Только стадия и короткие поля.
    const notShortKeys = Object.keys(noLong).filter(
        key =>
            isUserField(key) &&
            dealValueBytes(noLong[key]) > BASE_DEAL_SHORT_VALUE_BYTES,
    );
    if (notShortKeys.length) {
        push(
            BASE_DEAL_UPDATE_VARIANT.minimal,
            withoutKeys(noLong, notShortKeys),
            [...longKeys, ...notShortKeys],
        );
    }
    return variants;
};

/** Крупные значения обновления — для лога отказа: какие поля и сколько байт. */
export const describeDealFieldSizes = (fields: Partial<IBXDeal>): string => {
    const sizes = Object.entries(fields)
        .map(([key, value]) => ({ key, bytes: dealValueBytes(value) }))
        .filter(({ bytes }) => bytes > BASE_DEAL_SHORT_VALUE_BYTES)
        .sort((a, b) => b.bytes - a.bytes)
        .map(({ key, bytes }) => `${key}=${bytes}Б`);
    return (
        `полей: ${Object.keys(fields).length}` +
        (sizes.length ? `, крупные: ${sizes.join(', ')}` : '')
    );
};
