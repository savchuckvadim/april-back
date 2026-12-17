import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { BaseDealUpdate } from '../services/deal/base-deal-update/base-deal-update.types';
import {
    BASE_DEAL_SURVEY_PREVIEW_CHARS,
    BASE_DEAL_SURVEY_PREVIEW_SUFFIX,
    BASE_DEAL_UPDATE_VARIANT,
    buildBaseDealUpdateVariants,
    dealValueBytes,
    describeDealFieldSizes,
} from '../services/deal/base-deal-update/base-deal-update.variants';
import { fromBatchSafeText } from '../services/deal/base-deal-update/batch-safe-text.util';

/**
 * Урезанные варианты записи основной сделки: строка сделки переполняется
 * ЧИСЛОМ длинных текстовых полей (каждое длиннее ~768 байт стоит в ней 768),
 * поэтому варианты убирают длинные значения, а не обрезают их на треть.
 */

const SURVEY_KEY = 'UF_CRM_OP_5K_CLIENT';
const HISTORY_KEY = 'UF_CRM_OP_HISTORY';
const DATE_KEY = 'UF_CRM_CALL_LAST_DATE';

/** Русский текст заданной длины в символах. */
const ru = (chars: number): string => 'а'.repeat(chars);

const update = (
    fields: BaseDealUpdate['fields'],
    survey: BaseDealUpdate['survey'] = [],
): BaseDealUpdate => ({ dealId: 143623, fields, survey });

const labels = (value: BaseDealUpdate) =>
    buildBaseDealUpdateVariants(value).map(variant => variant.label);

describe('fromBatchSafeText — обратное к toBatchSafeText', () => {
    it.each([
        'Строка 1\nСтрока 2',
        'цена 100% + скидка & бонус #1',
        'литерал %0A и %25 в тексте',
        '',
    ])('%j возвращается без потерь', text => {
        expect(fromBatchSafeText(toBatchSafeText(text))).toBe(text);
    });
});

describe('dealValueBytes — размер значения в строке сделки', () => {
    it('считает текст без batch-экранирования: перенос — 1 байт, кириллица — 2', () => {
        expect(dealValueBytes(toBatchSafeText('аб\nв'))).toBe(7);
    });

    it('пустые значения ничего не стоят, числа — длиной записи', () => {
        expect(dealValueBytes(undefined)).toBe(0);
        expect(dealValueBytes(12345)).toBe(5);
    });

    it('множественное поле — сумма значений и служебной разметки', () => {
        expect(dealValueBytes(['аа', 'б'])).toBe(4 + 12 + 2 + 12);
    });
});

describe('buildBaseDealUpdateVariants', () => {
    it('коротких полей не урезает — единственный вариант «полностью»', () => {
        expect(
            labels(
                update({
                    STAGE_ID: 'C31:PRESENTATION',
                    [DATE_KEY]: '17.12.2026',
                }),
            ),
        ).toEqual([BASE_DEAL_UPDATE_VARIANT.full]);
    });

    it('длинный ответ анкеты — начало и пометка, полный текст — в ленту', () => {
        const answer = `${ru(150)}\nвторой абзац & #1`;
        const variants = buildBaseDealUpdateVariants(
            update(
                {
                    STAGE_ID: 'C31:PRESENTATION',
                    [SURVEY_KEY]: toBatchSafeText(answer),
                },
                [{ key: SURVEY_KEY, title: '5К: клиент' }],
            ),
        );

        const preview = variants[1];
        expect(preview.label).toBe(BASE_DEAL_UPDATE_VARIANT.surveyPreview);
        expect(fromBatchSafeText(String(preview.fields[SURVEY_KEY]))).toBe(
            `${ru(BASE_DEAL_SURVEY_PREVIEW_CHARS)}${BASE_DEAL_SURVEY_PREVIEW_SUFFIX}`,
        );
        expect(preview.fields.STAGE_ID).toBe('C31:PRESENTATION');
        expect(preview.surveyOverflow).toEqual([
            { title: '5К: клиент', text: answer },
        ]);
    });

    it('короткий ответ анкеты не трогается', () => {
        expect(
            labels(
                update({ [SURVEY_KEY]: ru(BASE_DEAL_SURVEY_PREVIEW_CHARS) }, [
                    { key: SURVEY_KEY, title: '5К: клиент' },
                ]),
            ),
        ).toEqual([
            BASE_DEAL_UPDATE_VARIANT.full,
            BASE_DEAL_UPDATE_VARIANT.minimal,
        ]);
    });

    it('длинная история не пишется — в сделке остаётся прежняя, стадия и даты идут', () => {
        const variants = buildBaseDealUpdateVariants(
            update({
                STAGE_ID: 'C31:PRESENTATION',
                ASSIGNED_BY_ID: '433',
                [HISTORY_KEY]: toBatchSafeText(ru(400)),
                [DATE_KEY]: '17.12.2026 14:04:00',
            }),
        );

        expect(variants.map(variant => variant.label)).toEqual([
            BASE_DEAL_UPDATE_VARIANT.full,
            BASE_DEAL_UPDATE_VARIANT.noLongTexts,
        ]);
        expect(variants[1].fields).toEqual({
            STAGE_ID: 'C31:PRESENTATION',
            ASSIGNED_BY_ID: '433',
            [DATE_KEY]: '17.12.2026 14:04:00',
        });
        expect(variants[1].dropped).toEqual([HISTORY_KEY]);
    });

    it('минимальный вариант: стадия, ответственный и короткие поля; анкета — в ленту', () => {
        const variants = buildBaseDealUpdateVariants(
            update(
                {
                    STAGE_ID: 'C31:PRESENTATION',
                    [SURVEY_KEY]: toBatchSafeText(ru(150)),
                    [HISTORY_KEY]: toBatchSafeText(ru(400)),
                    UF_CRM_OP_COMMENT: ru(60),
                    [DATE_KEY]: '17.12.2026',
                },
                [{ key: SURVEY_KEY, title: '5К: клиент' }],
            ),
        );

        expect(variants.map(variant => variant.label)).toEqual([
            BASE_DEAL_UPDATE_VARIANT.full,
            BASE_DEAL_UPDATE_VARIANT.surveyPreview,
            BASE_DEAL_UPDATE_VARIANT.noLongTexts,
            BASE_DEAL_UPDATE_VARIANT.minimal,
        ]);
        const minimal = variants[3];
        expect(minimal.fields).toEqual({
            STAGE_ID: 'C31:PRESENTATION',
            [DATE_KEY]: '17.12.2026',
        });
        expect(minimal.dropped).toEqual([
            HISTORY_KEY,
            SURVEY_KEY,
            'UF_CRM_OP_COMMENT',
        ]);
        expect(minimal.surveyOverflow).toEqual([
            { title: '5К: клиент', text: ru(150) },
        ]);
    });
});

describe('describeDealFieldSizes — след отказа в логе', () => {
    it('называет крупные поля по убыванию размера, без значений', () => {
        expect(
            describeDealFieldSizes({
                STAGE_ID: 'C31:PRESENTATION',
                [HISTORY_KEY]: ru(400),
                [SURVEY_KEY]: ru(50),
            }),
        ).toBe(`полей: 3, крупные: ${HISTORY_KEY}=800Б, ${SURVEY_KEY}=100Б`);
    });
});
