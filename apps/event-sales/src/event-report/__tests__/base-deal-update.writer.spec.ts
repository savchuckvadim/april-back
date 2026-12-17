import { Logger } from '@nestjs/common';
import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { BitrixService } from '@/modules/bitrix';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { BaseDealUpdate } from '../services/deal/base-deal-update/base-deal-update.types';
import {
    BASE_DEAL_UPDATE_STATUS,
    BaseDealUpdateWriter,
    surveyTimelineComments,
} from '../services/deal/base-deal-update/base-deal-update.writer';
import { BASE_DEAL_UPDATE_VARIANT } from '../services/deal/base-deal-update/base-deal-update.variants';
import { mergeBaseDealUpdates } from '../services/deal/base-deal-update/base-deal-update.merge';

/**
 * Обновление основной сделки своей пачкой (gsv, сделка 143623, 17.12.2026):
 * переполненная строка сделки откатывает только эту пачку, запись
 * повторяется урезанной, а отчёт не превращается в «не записан».
 */

const CMD = 'update_base_deal_143623';
const SURVEY_KEY = 'UF_CRM_OP_5K_CLIENT';

const ok = (): IBitrixBatchResponseResult =>
    ({
        result: { [CMD]: true },
        result_error: [],
    }) as unknown as IBitrixBatchResponseResult;

const failed = (
    error: string,
    description: string,
): IBitrixBatchResponseResult =>
    ({
        result: {},
        result_error: { [CMD]: { error, error_description: description } },
    }) as unknown as IBitrixBatchResponseResult;

const sqlError = () => failed('ERROR_CORE', 'SQL query error!');

/** Фейковый Битрикс: ответы пачек по очереди, отправленные поля — по порядку. */
const makeBitrix = (responses: Array<IBitrixBatchResponseResult | Error>) => {
    const sent: Array<{ cmd: string; fields: Record<string, unknown> }> = [];
    const comments: string[] = [];
    let call = 0;
    const bitrix = {
        batch: {
            deal: {
                update: (
                    cmd: string,
                    _id: number,
                    fields: Record<string, unknown>,
                ) => sent.push({ cmd, fields }),
            },
        },
        api: {
            callBatchWithConcurrency: (): Promise<
                IBitrixBatchResponseResult[]
            > => {
                const response = responses[call++];
                return response instanceof Error
                    ? Promise.reject(response)
                    : Promise.resolve([response]);
            },
        },
        timeline: {
            addTimelineComment: jest.fn((data: { COMMENT: string }) => {
                comments.push(data.COMMENT);
                return Promise.resolve({ result: 1 });
            }),
        },
    };
    return {
        bitrix: bitrix as unknown as BitrixService,
        raw: bitrix,
        sent,
        comments,
    };
};

const update = (): BaseDealUpdate => ({
    dealId: 143623,
    fields: {
        STAGE_ID: 'C31:PRESENTATION',
        [SURVEY_KEY]: toBatchSafeText(`${'а'.repeat(150)}\nи ещё & #1`),
        UF_CRM_OP_HISTORY: toBatchSafeText('б'.repeat(400)),
    },
    survey: [{ key: SURVEY_KEY, title: '5К: клиент' }],
});

describe('BaseDealUpdateWriter', () => {
    it('обновлять нечего — к Битриксу не обращается', async () => {
        const { bitrix, sent } = makeBitrix([]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            null,
        );

        expect(outcome.status).toBe(BASE_DEAL_UPDATE_STATUS.skipped);
        expect(sent).toEqual([]);
    });

    it('поля влезли — одна пачка из одной команды, лента не трогается', async () => {
        const { bitrix, raw, sent } = makeBitrix([ok()]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome).toMatchObject({
            status: BASE_DEAL_UPDATE_STATUS.written,
            variant: BASE_DEAL_UPDATE_VARIANT.full,
        });
        expect(sent).toEqual([{ cmd: CMD, fields: update().fields }]);
        expect(raw.timeline.addTimelineComment).not.toHaveBeenCalled();
    });

    it('строка переполнена — повтор с краткой анкетой, полный текст — в ленту сделки', async () => {
        const { bitrix, sent, comments } = makeBitrix([sqlError(), ok()]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome).toMatchObject({
            status: BASE_DEAL_UPDATE_STATUS.degraded,
            variant: BASE_DEAL_UPDATE_VARIANT.surveyPreview,
        });
        expect(sent).toHaveLength(2);
        expect(String(sent[1].fields[SURVEY_KEY])).toContain(
            toBatchSafeText('(полностью — в ленте сделки)'),
        );
        expect(comments).toHaveLength(1);
        // Прямой вызов: текст без batch-экранирования.
        expect(comments[0]).toContain(
            `5К: клиент:\n${'а'.repeat(150)}\nи ещё & #1`,
        );
    });

    it('переполнение держится — доходит до минимального варианта (стадия)', async () => {
        const { bitrix, sent } = makeBitrix([
            sqlError(),
            sqlError(),
            sqlError(),
            ok(),
        ]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome.status).toBe(BASE_DEAL_UPDATE_STATUS.degraded);
        expect(outcome.variant).toBe(BASE_DEAL_UPDATE_VARIANT.minimal);
        expect(sent[3].fields).toEqual({ STAGE_ID: 'C31:PRESENTATION' });
    });

    it('не влез даже минимальный — итог failed, исключения нет', async () => {
        const { bitrix, sent } = makeBitrix([
            sqlError(),
            sqlError(),
            sqlError(),
            sqlError(),
        ]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome).toMatchObject({
            status: BASE_DEAL_UPDATE_STATUS.failed,
            error: 'ERROR_CORE · SQL query error!',
        });
        expect(sent).toHaveLength(4);
    });

    it('сделка так и не записана — тревога в Telegram с порталом и сделкой', async () => {
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
        const { bitrix } = makeBitrix([
            failed('ACCESS_DENIED', 'Access denied'),
        ]);

        await new BaseDealUpdateWriter(bitrix, 'gsv').write(update());

        expect(error).toHaveBeenCalledWith(
            expect.stringContaining(
                'сделка отчёта НЕ обновлена (gsv, сделка 143623)',
            ),
            expect.objectContaining({
                telegram: true,
                domain: 'gsv',
                dealId: 143623,
            }),
        );
        error.mockRestore();
    });

    it('безликий «Internal server error» тоже ведёт к урезанной записи', async () => {
        const { bitrix, sent } = makeBitrix([
            failed('', 'Internal server error.'),
            ok(),
        ]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome.status).toBe(BASE_DEAL_UPDATE_STATUS.degraded);
        expect(sent).toHaveLength(2);
    });

    it('writeAll: сделка-владелец и основная — одна сделка, одна запись, основная сильнее', async () => {
        const { bitrix, sent } = makeBitrix([ok()]);

        const outcomes = await new BaseDealUpdateWriter(bitrix, 'gsv').writeAll(
            [
                {
                    dealId: 143623,
                    fields: {
                        UF_CRM_OP_HISTORY: 'история',
                        STAGE_ID: 'C31:NEW',
                    },
                    survey: [],
                },
                null,
                {
                    dealId: 143623,
                    fields: { STAGE_ID: 'C31:PRESENTATION' },
                    survey: [],
                },
            ],
        );

        expect(outcomes).toHaveLength(1);
        expect(sent).toEqual([
            {
                cmd: CMD,
                fields: {
                    UF_CRM_OP_HISTORY: 'история',
                    STAGE_ID: 'C31:PRESENTATION',
                },
            },
        ]);
    });

    it('другая ошибка — без повторов: урезание не поможет', async () => {
        const { bitrix, sent } = makeBitrix([
            failed('ACCESS_DENIED', 'Access denied'),
        ]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome.status).toBe(BASE_DEAL_UPDATE_STATUS.failed);
        expect(sent).toHaveLength(1);
    });

    it('пачка не выполнена (сеть, 500) — failed без исключения', async () => {
        const { bitrix } = makeBitrix([new Error('Батч-чанк не выполнен')]);

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome).toMatchObject({
            status: BASE_DEAL_UPDATE_STATUS.failed,
            error: 'Батч-чанк не выполнен',
        });
    });

    it('лента не записалась — сделка всё равно считается записанной', async () => {
        const { bitrix, raw } = makeBitrix([sqlError(), ok()]);
        raw.timeline.addTimelineComment.mockRejectedValueOnce(
            new Error('timeout'),
        );

        const outcome = await new BaseDealUpdateWriter(bitrix, 'gsv').write(
            update(),
        );

        expect(outcome.status).toBe(BASE_DEAL_UPDATE_STATUS.degraded);
    });
});

describe('mergeBaseDealUpdates', () => {
    it('разные сделки — по записи на каждую, в порядке появления', () => {
        const a = { dealId: 1, fields: { STAGE_ID: 'A' }, survey: [] };
        const b = { dealId: 2, fields: { STAGE_ID: 'B' }, survey: [] };

        expect(mergeBaseDealUpdates([a, undefined, b])).toEqual([a, b]);
    });

    it('анкета одной сделки сливается по ключу, позднее название сильнее', () => {
        const merged = mergeBaseDealUpdates([
            {
                dealId: 1,
                fields: {},
                survey: [
                    { key: 'UF_A', title: 'старое' },
                    { key: 'UF_B', title: 'Б' },
                ],
            },
            {
                dealId: 1,
                fields: {},
                survey: [{ key: 'UF_A', title: 'новое' }],
            },
        ]);

        expect(merged[0].survey).toEqual([
            { key: 'UF_B', title: 'Б' },
            { key: 'UF_A', title: 'новое' },
        ]);
    });
});

describe('surveyTimelineComments', () => {
    it('заголовок и ответы через пустую строку', () => {
        expect(
            surveyTimelineComments([
                { title: 'Хвост', text: 'хочет' },
                { title: '5К', text: 'клиент' },
            ]),
        ).toEqual([
            'Ответы анкеты презентации не поместились в поля сделки целиком — полный текст:\n\n' +
                'Хвост:\nхочет\n\n5К:\nклиент',
        ]);
    });

    it('длинные ответы делятся на комментарии не длиннее 8000 символов', () => {
        const comments = surveyTimelineComments([
            { title: 'Хвост', text: 'ж'.repeat(6000) },
            { title: '5К', text: 'щ'.repeat(9000) },
        ]);

        expect(comments.length).toBeGreaterThan(1);
        for (const comment of comments) {
            expect(comment.length).toBeLessThanOrEqual(8000);
        }
        expect(comments.join('').replace(/[^жщ]/g, '').length).toBe(15000);
    });
});
