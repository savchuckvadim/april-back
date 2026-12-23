import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PozvonRestartWriter } from '../services/pozvon-restart.writer';

/**
 * Перезапуск робота автодозвона: сделка уходит в промежуточную стадию и
 * возвращается в стадию прозвона.
 *
 * Главное, что проверяем: шаги РАЗДЕЛЬНЫЕ и второй идёт только по тем
 * сделкам, которые сдвинулись первым. Если это сломается, сделка останется
 * в промежуточной стадии — робот её не звонит, а в журнале «перезапущено».
 */

const POZVON = { categoryId: '97', stageId: 'C97:UC_YJOC8K' };
const DOZVON = { categoryId: '97', stageId: 'C97:UC_8144OL' };

type UpdateCall = [number | string, Partial<IBXDeal>];

/** Портал с полями следа (или без них) — UF-ключи `UF_CRM_<bitrixId>`. */
const portalWith = (fields: Record<string, string>): PortalModel =>
    ({
        getEntityFieldByCode: (_entity: string, code: string) =>
            fields[code] ? { bitrixId: fields[code] } : undefined,
    }) as unknown as PortalModel;

const makeWriter = (
    fail?: (dealId: number, stageId: string) => boolean,
    portal: PortalModel = portalWith({}),
    counts: Record<number, number> = {},
) => {
    const calls: UpdateCall[] = [];
    const update = jest.fn(
        (dealId: number | string, data: Partial<IBXDeal>) => {
            calls.push([dealId, data]);
            if (fail?.(Number(dealId), String(data.STAGE_ID))) {
                return Promise.reject(new Error('Bitrix сказал нет'));
            }
            return Promise.resolve({});
        },
    );
    const all = jest.fn(() =>
        Promise.resolve(
            Object.entries(counts).map(([id, count]) => ({
                ID: Number(id),
                UF_CRM_POZVON_N: count,
            })),
        ),
    );
    const bitrix = { deal: { update, all } } as unknown as BitrixService;
    return {
        writer: new PozvonRestartWriter(bitrix, portal, 'gsr.bitrix24.ru'),
        calls,
        update,
    };
};

/** Сделки, которые на этом шаге получили указанную стадию. */
const movedTo = (calls: UpdateCall[], stageId: string): number[] =>
    calls
        .filter(([, data]) => data.STAGE_ID === stageId)
        .map(([id]) => Number(id));

describe('PozvonRestartWriter', () => {
    let errors: string[];

    beforeEach(() => {
        errors = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            (message: unknown) => {
                errors.push(String(message));
            },
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('двигает в промежуточную стадию, затем обратно в прозвон', async () => {
        const { writer, calls } = makeWriter();

        const result = await writer.restart([10, 11], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        expect(movedTo(calls, DOZVON.stageId)).toEqual([10, 11]);
        expect(movedTo(calls, POZVON.stageId)).toEqual([10, 11]);
        expect(result).toEqual({ restarted: [10, 11], stuck: [], failed: [] });
    });

    it('порядок шагов: сперва ВСЕ в промежуточную, потом обратно', async () => {
        const { writer, calls } = makeWriter();

        await writer.restart([10, 11], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        const stages = calls.map(([, data]) => String(data.STAGE_ID));
        expect(stages).toEqual([
            DOZVON.stageId,
            DOZVON.stageId,
            POZVON.stageId,
            POZVON.stageId,
        ]);
    });

    it('не ушла в промежуточную — второго шага по ней нет', async () => {
        const { writer, calls } = makeWriter(
            (id, stage) => id === 11 && stage === DOZVON.stageId,
        );

        const result = await writer.restart([10, 11], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        expect(result.failed).toEqual([11]);
        expect(result.restarted).toEqual([10]);
        expect(movedTo(calls, POZVON.stageId)).toEqual([10]);
    });

    it('застряла в промежуточной — тревога в Telegram', async () => {
        const { writer } = makeWriter(
            (id, stage) => id === 11 && stage === POZVON.stageId,
        );

        const result = await writer.restart([10, 11], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        expect(result.stuck).toEqual([11]);
        expect(result.restarted).toEqual([10]);
        expect(errors.join(' ')).toContain('застряли');
    });

    it('ни одна не сдвинулась — второго шага нет вовсе', async () => {
        const { writer, calls } = makeWriter(
            (_id, stage) => stage === DOZVON.stageId,
        );

        const result = await writer.restart([10, 11], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        expect(result).toEqual({
            restarted: [],
            stuck: [],
            failed: [10, 11],
        });
        expect(movedTo(calls, POZVON.stageId)).toEqual([]);
    });

    it('пустой список — Битрикс не дёргается', async () => {
        const { writer, update } = makeWriter();

        const result = await writer.restart([], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        expect(update).not.toHaveBeenCalled();
        expect(result).toEqual({ restarted: [], stuck: [], failed: [] });
    });

    it('пишет воронку вместе со стадией', async () => {
        const { writer, calls } = makeWriter();

        await writer.restart([10], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        expect(calls[0][1]).toEqual({
            CATEGORY_ID: '97',
            STAGE_ID: DOZVON.stageId,
        });
    });

    /*
     * Робот автодозвона звонит ТОЛЬКО по сделкам сотрудника-бота. Сделку из
     * «Дозвона» ведёт живой менеджер, и без переназначения она вернулась бы в
     * «Прозвон» на менеджере — молча не звонясь (урок 22.12.2026).
     */
    it('на возврате в прозвон ставит ответственного-бота', async () => {
        const { writer, calls } = makeWriter();

        await writer.restart([10], POZVON, DOZVON, {
            botUserId: 643,
            now: 'NOW',
            pauseMs: 0,
        });

        const stepOne = calls.find(
            ([, data]) => data.STAGE_ID === DOZVON.stageId,
        );
        const stepTwo = calls.find(
            ([, data]) => data.STAGE_ID === POZVON.stageId,
        );
        // Шаг 1 ответственного не трогает: сделка уходит ИЗ прозвона.
        expect(stepOne?.[1].ASSIGNED_BY_ID).toBeUndefined();
        expect(stepTwo?.[1].ASSIGNED_BY_ID).toBe('643');
    });

    it('бот не задан (0) — ответственный не меняется', async () => {
        const { writer, calls } = makeWriter();

        await writer.restart([10], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });

        expect(
            calls.every(([, data]) => data.ASSIGNED_BY_ID === undefined),
        ).toBe(true);
    });

    it('на возврате пишет след: дату и счётчик от текущего значения', async () => {
        // До 23.12.2026 перезапуск следа не писал, и «сколько раз» считал
        // только отправки.
        const { writer, calls } = makeWriter(
            undefined,
            portalWith({
                op_pozvon_last_at: 'POZVON_AT',
                op_pozvon_count: 'POZVON_N',
            }),
            { 10: 4 },
        );
        await writer.restart([10, 11], POZVON, DOZVON, {
            botUserId: 643,
            now: 'NOW',
            pauseMs: 0,
        });
        const back = calls.filter(
            ([, data]) => data.STAGE_ID === POZVON.stageId,
        );
        const byId = new Map(
            back.map(([id, data]) => [
                Number(id),
                data as Record<string, unknown>,
            ]),
        );
        expect(byId.get(10)?.UF_CRM_POZVON_N).toBe(5);
        expect(byId.get(11)?.UF_CRM_POZVON_N).toBe(1);
        expect(byId.get(10)?.UF_CRM_POZVON_AT).toBe('NOW');
        // На уводе в «Дозвон» следа нет.
        const out = calls.filter(
            ([, data]) => data.STAGE_ID === DOZVON.stageId,
        );
        expect(out.every(([, data]) => !('UF_CRM_POZVON_N' in data))).toBe(
            true,
        );
    });

    it('счётчик не прочитался — пишем только дату, а не сбрасываем в 1', async () => {
        const update = jest.fn(() => Promise.resolve({}));
        const all = jest.fn(() => Promise.reject(new Error('Bitrix 500')));
        const bitrix = { deal: { update, all } } as unknown as BitrixService;
        const writer = new PozvonRestartWriter(
            bitrix,
            portalWith({
                op_pozvon_last_at: 'POZVON_AT',
                op_pozvon_count: 'POZVON_N',
            }),
            'gsr.bitrix24.ru',
        );
        await writer.restart([10], POZVON, DOZVON, {
            botUserId: 0,
            now: 'NOW',
            pauseMs: 0,
        });
        const back = update.mock.calls.find(
            call =>
                (call as unknown as [number, Record<string, unknown>])[1]
                    .STAGE_ID === POZVON.stageId,
        ) as unknown as [number, Record<string, unknown>];
        expect(back[1].UF_CRM_POZVON_AT).toBe('NOW');
        expect('UF_CRM_POZVON_N' in back[1]).toBe(false);
    });
});
