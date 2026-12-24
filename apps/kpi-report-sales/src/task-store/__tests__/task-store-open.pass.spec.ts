import { ETimeZone } from '@lib/shared/lib/date';
import type { KpiTaskStorePassContext } from '../lib/task-store-pass.types';
import { KpiTaskStoreOpenPass } from '../use-cases/task-store-open.pass';
import { KpiTaskStoreReader } from '../use-cases/task-store.reader';
import {
    DOMAIN,
    factRow,
    FakeTaskBitrix,
    GROUP,
    MemoryFacts,
    rawTask,
    syncState,
} from './task-store.fixture';

const END = new Date('2026-12-24T00:36:00Z');

const contextOf = (bitrix: FakeTaskBitrix): KpiTaskStorePassContext => ({
    domain: DOMAIN,
    portalId: 1n,
    groupId: GROUP,
    sync: syncState(),
    reader: new KpiTaskStoreReader(bitrix, ETimeZone.EUROPE_MOSCOW),
    startedAt: new Date('2026-12-24T00:30:00Z'),
    now: () => END,
});

describe('KpiTaskStoreOpenPass (ночная перечитка открытых)', () => {
    it('открытые группы — upsert; пропавшие открытые дочитываются по номерам: закрылась — обновлена, ушла из группы и удалена — удалены', async () => {
        const facts = new MemoryFacts([
            factRow(1), // по-прежнему открыта
            factRow(2), // закрылась — придёт по номеру закрытой
            factRow(3), // ушла в другую группу
            factRow(4), // удалена в Битриксе
            factRow(5, { status: 5 }), // закрытая в базе — не трогаем
        ]);
        const bitrix = new FakeTaskBitrix([
            rawTask(1, { changedDate: '2026-12-23T12:00:00+03:00' }),
            rawTask(2, {
                realStatus: '5',
                closedDate: '2026-12-23T15:00:00+03:00',
            }),
            rawTask(3, { groupId: '7' }),
            rawTask(5, { realStatus: '5' }),
            rawTask(6), // новая открытая
        ]);
        const report = await new KpiTaskStoreOpenPass(facts).run(
            contextOf(bitrix),
        );
        expect(report.failure).toBeUndefined();
        expect(facts.rows.get(2)?.status).toBe(5);
        expect(facts.rows.get(2)?.closedAt).toEqual(
            new Date('2026-12-23T12:00:00Z'),
        );
        expect(facts.rows.has(3)).toBe(false);
        expect(facts.rows.has(4)).toBe(false);
        expect(facts.rows.has(5)).toBe(true);
        expect(facts.rows.has(6)).toBe(true);
        expect(facts.rows.get(1)?.changedAt).toEqual(
            new Date('2026-12-23T09:00:00Z'),
        );
        expect(report.deleted).toBe(2);
    });

    it('дочитка по номерам — без фильтра группы, только пропавшие открытые', async () => {
        const facts = new MemoryFacts([factRow(1), factRow(2)]);
        const bitrix = new FakeTaskBitrix([
            rawTask(1),
            rawTask(2, { realStatus: '4' }),
        ]);
        await new KpiTaskStoreOpenPass(facts).run(contextOf(bitrix));
        const byIds = bitrix.calls.filter(call => Array.isArray(call['ID']));
        expect(byIds).toEqual([{ ID: [2] }]);
        expect(bitrix.calls[0]).toEqual(
            expect.objectContaining({
                GROUP_ID: GROUP,
                '!REAL_STATUS': ['4', '5'],
            }),
        );
    });

    it('отметка — только перечитка открытых; курсор дочитки не трогаем', async () => {
        const report = await new KpiTaskStoreOpenPass(new MemoryFacts()).run(
            contextOf(new FakeTaskBitrix([rawTask(1)])),
        );
        expect(report.marks).toEqual({ openReloadedAt: END });
    });

    it('в проходе строка с неразобранным статусом — «ошибка»: пропавшие не дочитываются и не удаляются', async () => {
        const facts = new MemoryFacts([factRow(2), factRow(4)]);
        const bitrix = new FakeTaskBitrix([
            rawTask(1),
            rawTask(2, { realStatus: '' }),
        ]);
        const report = await new KpiTaskStoreOpenPass(facts).run(
            contextOf(bitrix),
        );
        expect(report.failure).toContain(
            'у 1 строк ответа Битрикса не разобран номер или статус задачи',
        );
        expect(report.marks).toEqual({});
        expect(report.deleted).toBe(0);
        expect(bitrix.calls.some(call => Array.isArray(call['ID']))).toBe(
            false,
        );
        expect(facts.rows.has(2)).toBe(true);
        expect(facts.rows.has(4)).toBe(true);
    });

    it('пропавшая открытая пришла по номеру с неразобранным статусом — «ошибка», ничего не удалено', async () => {
        const facts = new MemoryFacts([factRow(2), factRow(4)]);
        const bitrix = new FakeTaskBitrix([
            rawTask(1),
            rawTask(2, { groupId: '7', realStatus: '' }),
        ]);
        const report = await new KpiTaskStoreOpenPass(facts).run(
            contextOf(bitrix),
        );
        expect(report.failure).toContain('пропавшие открытые не удалены');
        expect(report.marks).toEqual({});
        expect(facts.rows.has(2)).toBe(true);
        expect(facts.rows.has(4)).toBe(true);
    });

    it('сбой посередине — пропавшие не дочитываются и не удаляются', async () => {
        const facts = new MemoryFacts([factRow(900)]);
        const bitrix = new FakeTaskBitrix(
            Array.from({ length: 60 }, (_, index) => rawTask(index + 1)),
        );
        bitrix.failOnCall = 2;
        await expect(
            new KpiTaskStoreOpenPass(facts).run(contextOf(bitrix)),
        ).rejects.toThrow('Битрикс: таймаут');
        expect(facts.rows.has(900)).toBe(true);
    });
});
