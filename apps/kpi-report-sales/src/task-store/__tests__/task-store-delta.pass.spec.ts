import { ETimeZone } from '@lib/shared/lib/date';
import type { KpiTaskSyncState } from '@lib/kpi-task-store';
import type { KpiTaskStorePassContext } from '../lib/task-store-pass.types';
import { KpiTaskStoreDeltaPass } from '../use-cases/task-store-delta.pass';
import { KpiTaskStoreReader } from '../use-cases/task-store.reader';
import {
    DOMAIN,
    factRow,
    FakeTaskBitrix,
    GROUP,
    MemoryFacts,
    rawTask,
    rawTasks,
    syncState,
} from './task-store.fixture';

/** Курсор 09:00 МСК (06:00Z), проход начат в 09:15 МСК. */
const CURSOR = new Date('2026-12-23T06:00:00Z');
const STARTED = new Date('2026-12-23T06:15:00Z');
const END = new Date('2026-12-23T06:15:02Z');

const contextOf = (
    bitrix: FakeTaskBitrix,
    sync: KpiTaskSyncState = syncState({ cursorChangedAt: CURSOR }),
    entryPageCap?: number,
): KpiTaskStorePassContext => ({
    domain: DOMAIN,
    portalId: 1n,
    groupId: GROUP,
    sync,
    reader: new KpiTaskStoreReader(bitrix, ETimeZone.EUROPE_MOSCOW),
    startedAt: STARTED,
    now: () => END,
    ...(entryPageCap !== undefined ? { entryPageCap } : {}),
});

describe('KpiTaskStoreDeltaPass (дочитка по CHANGED_DATE)', () => {
    it('фильтр — курсор минус 10 минут в Z-формате, БЕЗ группы, курсор >ID', async () => {
        const bitrix = new FakeTaskBitrix([]);
        await new KpiTaskStoreDeltaPass(new MemoryFacts()).run(
            contextOf(bitrix),
        );
        expect(bitrix.calls).toEqual([
            { '>=CHANGED_DATE': '2026-12-23T05:50:00.000Z', '>ID': 0 },
        ]);
    });

    it('курсор двигается по max changed_at прочитанного; отметка дочитки — конец прохода', async () => {
        const bitrix = new FakeTaskBitrix([
            rawTask(10, { changedDate: '2026-12-23T09:05:00+03:00' }),
            rawTask(11, { changedDate: '2026-12-23T09:12:30+03:00' }),
            rawTask(12, { changedDate: '2026-12-23T08:55:00+03:00' }),
        ]);
        const facts = new MemoryFacts();
        const report = await new KpiTaskStoreDeltaPass(facts).run(
            contextOf(bitrix),
        );
        expect(report.marks).toEqual({
            cursorChangedAt: new Date('2026-12-23T06:12:30Z'),
            deltaAt: END,
        });
        expect(facts.rows.size).toBe(3);
    });

    it('изменений нет — курсор прежний', async () => {
        const report = await new KpiTaskStoreDeltaPass(new MemoryFacts()).run(
            contextOf(new FakeTaskBitrix([])),
        );
        expect(report.marks.cursorChangedAt).toEqual(CURSOR);
    });

    it('задача ушла в чужую группу — строка удалена; чужая, которой не было, — ничего', async () => {
        const facts = new MemoryFacts([factRow(20)]);
        const bitrix = new FakeTaskBitrix([
            rawTask(20, {
                groupId: '7',
                changedDate: '2026-12-23T09:10:00+03:00',
            }),
            rawTask(21, {
                groupId: '7',
                changedDate: '2026-12-23T09:10:00+03:00',
            }),
        ]);
        const report = await new KpiTaskStoreDeltaPass(facts).run(
            contextOf(bitrix),
        );
        expect(facts.rows.has(20)).toBe(false);
        expect(facts.rows.has(21)).toBe(false);
        expect(report.deleted).toBe(1);
    });

    it('дата изменения впереди начала прохода (часы Битрикса) — курсор не дальше начала', async () => {
        const report = await new KpiTaskStoreDeltaPass(new MemoryFacts()).run(
            contextOf(
                new FakeTaskBitrix([
                    rawTask(30, { changedDate: '2026-12-23T10:00:00+03:00' }),
                ]),
            ),
        );
        expect(report.marks.cursorChangedAt).toEqual(STARTED);
    });

    it('предохранитель 100 страниц (фон): упёрлись — курсор СБРОШЕН («курсор отстал»), понятная причина, записанное остаётся', async () => {
        const changed = '2026-12-23T09:10:00+03:00';
        const facts = new MemoryFacts();
        const bitrix = new FakeTaskBitrix(
            rawTasks(100 * 50 + 1, () => ({ changedDate: changed })),
        );
        const report = await new KpiTaskStoreDeltaPass(facts).run(
            contextOf(bitrix),
        );
        expect(bitrix.calls).toHaveLength(100);
        expect(report.marks).toEqual({});
        expect(report.cursorLost).toBe(true);
        expect(report.failure).toMatch(
            /^дочитка упёрлась в предохранитель страниц /,
        );
        expect(report.failure).toContain(
            'курсор (был 2026-12-23T06:00:00.000Z) сброшен: до полной перечитки дочиток нет',
        );
        expect(facts.rows.size).toBe(5000);
    });

    it('дочитка на входе — свой малый предел страниц: упёрлась — «не удалась», курсор НЕ сброшен (дочитает фон)', async () => {
        const changed = '2026-12-23T09:10:00+03:00';
        const bitrix = new FakeTaskBitrix(
            rawTasks(20 * 50 + 1, () => ({ changedDate: changed })),
        );
        const report = await new KpiTaskStoreDeltaPass(new MemoryFacts()).run(
            contextOf(bitrix, undefined, 20),
        );
        expect(bitrix.calls).toHaveLength(20);
        expect(report.marks).toEqual({});
        expect(report.cursorLost).toBeUndefined();
        expect(report.failure).toContain(
            'на входе (20 страниц, изменено больше 1000 задач) — курсор не сдвинут, дочитает фон',
        );
    });

    it('строка ответа с неразобранным статусом — «ошибка», курсор не сдвинут (правку не теряем)', async () => {
        const report = await new KpiTaskStoreDeltaPass(new MemoryFacts()).run(
            contextOf(
                new FakeTaskBitrix([
                    rawTask(40, {
                        realStatus: '',
                        changedDate: '2026-12-23T09:10:00+03:00',
                    }),
                ]),
            ),
        );
        expect(report.marks).toEqual({});
        expect(report.cursorLost).toBeUndefined();
        expect(report.failure).toBe(
            'у 1 строк ответа Битрикса не разобран номер или статус задачи — курсор не сдвинут',
        );
    });
});
