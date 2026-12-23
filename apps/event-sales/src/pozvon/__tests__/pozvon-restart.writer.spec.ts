import { Logger } from '@nestjs/common';
import { PozvonRestartWriter } from '../services/pozvon-restart.writer';
import { fakeBitrix, fakePortal } from './fixtures/fake-bitrix';

/**
 * Перезапуск робота: «Дозвон» → пауза → «Прозвон», двумя ОТДЕЛЬНЫМИ
 * пакетами. Второй — только по сделкам, которые первый действительно сдвинул
 * (проверено чтением). Если это сломается, сделка останется в «Дозвоне» —
 * робот её не звонит, а в журнале «перезапущено».
 */

const POZVON = { categoryId: '97', stageId: 'C97:UC_YJOC8K' };
const DOZVON = { categoryId: '97', stageId: 'C97:UC_8144OL' };
const NOW = '2026-12-23T10:00:00+03:00';

const inPozvon = (...ids: number[]) =>
    ids.map(id => ({ ID: id, STAGE_ID: POZVON.stageId, ASSIGNED_BY_ID: '5' }));

const restart = (
    fake: ReturnType<typeof fakeBitrix>,
    ids: number[],
    botUserId = 643,
    portal = fakePortal(),
) =>
    new PozvonRestartWriter(fake.bitrix, portal, 'gsr.bitrix24.ru').restart(
        ids,
        POZVON,
        DOZVON,
        {
            botUserId,
            now: NOW,
            pauseMs: 0,
        },
    );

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

    it('круг стадий двумя пакетами: сперва все в «Дозвон», потом обратно', async () => {
        const fake = fakeBitrix({ deals: inPozvon(10, 11) });
        const result = await restart(fake, [10, 11]);
        expect(result).toEqual({ restarted: [10, 11], stuck: [], failed: [] });
        expect(fake.stageHistory.get(10)).toEqual([
            DOZVON.stageId,
            POZVON.stageId,
        ]);
        expect(fake.stageHistory.get(11)).toEqual([
            DOZVON.stageId,
            POZVON.stageId,
        ]);
        expect(fake.counters.batchCalls).toBe(2);
        expect(fake.counters.singleWrites).toBe(0);
    });

    it('бот ставится на возврате, а на уводе — нет', async () => {
        const fake = fakeBitrix({ deals: inPozvon(10) });
        await restart(fake, [10]);
        const [out, back] = fake.writes.filter(write => write.id === 10);
        expect(out.fields.ASSIGNED_BY_ID).toBeUndefined();
        expect(back.fields.ASSIGNED_BY_ID).toBe('643');
        expect(fake.deal(10)?.ASSIGNED_BY_ID).toBe('643');
    });

    it('бот не задан (0) — ответственный не меняется', async () => {
        const fake = fakeBitrix({ deals: inPozvon(10) });
        await restart(fake, [10], 0);
        expect(fake.deal(10)?.ASSIGNED_BY_ID).toBe('5');
    });

    it('на возврате пишет след: дату и счётчик от текущего значения', async () => {
        // До 23.12.2026 перезапуск следа не писал.
        const fake = fakeBitrix({
            deals: [
                { ...inPozvon(10)[0], UF_CRM_POZVON_N: '4' },
                ...inPozvon(11),
            ],
        });
        await restart(fake, [10, 11]);
        expect(fake.deal(10)?.UF_CRM_POZVON_N).toBe(5);
        expect(fake.deal(11)?.UF_CRM_POZVON_N).toBe(1);
        expect(fake.deal(10)?.UF_CRM_POZVON_AT).toBe(NOW);
        const out = fake.writes.filter(
            write => write.fields.STAGE_ID === DOZVON.stageId,
        );
        expect(out.every(write => !('UF_CRM_POZVON_N' in write.fields))).toBe(
            true,
        );
    });

    it('шаг 2 откатился пакетом — пойман чтением, сделки дописаны по одной', async () => {
        const fake = fakeBitrix({
            deals: inPozvon(10, 11),
            rollbackIf: command => command.fields.STAGE_ID === POZVON.stageId,
        });
        const result = await restart(fake, [10, 11]);
        expect(result.restarted.sort()).toEqual([10, 11]);
        expect(result.stuck).toEqual([]);
        expect([10, 11].map(id => fake.deal(id)?.STAGE_ID)).toEqual([
            POZVON.stageId,
            POZVON.stageId,
        ]);
    });

    it('не вернулась и по одной — «застряла», тревога в Telegram', async () => {
        const fake = fakeBitrix({
            deals: inPozvon(10, 11),
            rollbackIf: command =>
                command.id === 11 && command.fields.STAGE_ID === POZVON.stageId,
            failSingleIf: command =>
                command.id === 11 && command.fields.STAGE_ID === POZVON.stageId,
        });
        const result = await restart(fake, [10, 11]);
        expect(result.stuck).toEqual([11]);
        expect(fake.deal(11)?.STAGE_ID).toBe(DOZVON.stageId);
        expect(errors.join(' ')).toContain('застряли');
    });

    it('не ушла в «Дозвон» — второго шага по ней нет', async () => {
        const fake = fakeBitrix({
            deals: inPozvon(10, 11),
            rollbackIf: command =>
                command.id === 11 && command.fields.STAGE_ID === DOZVON.stageId,
            failSingleIf: command => command.id === 11,
        });
        const result = await restart(fake, [10, 11]);
        expect(result.failed).toEqual([11]);
        expect(fake.stageHistory.get(11)).toBeUndefined();
        expect(result.restarted).toEqual([10]);
    });

    it('чтения не работают — дописывает по одной, а счётчик не трогает, чтобы не сбросить в 1', async () => {
        const fake = fakeBitrix({
            deals: [{ ...inPozvon(10)[0], UF_CRM_POZVON_N: '4' }],
            failReads: true,
        });
        const result = await restart(fake, [10]);
        expect(result.restarted).toEqual([10]);
        expect(fake.deal(10)?.UF_CRM_POZVON_N).toBe('4');
        expect(fake.deal(10)?.UF_CRM_POZVON_AT).toBe(NOW);
    });

    it('пустой список — Битрикс не дёргается', async () => {
        const fake = fakeBitrix();
        expect(await restart(fake, [])).toEqual({
            restarted: [],
            stuck: [],
            failed: [],
        });
        expect(fake.counters.batchCalls + fake.counters.reads).toBe(0);
    });
});
