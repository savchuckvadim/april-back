import { ETimeZone } from '@lib/shared/lib/date';
import type { KpiTaskStorePassContext } from '../lib/task-store-pass.types';
import { KpiTaskStoreFullPass } from '../use-cases/task-store-full.pass';
import { KpiTaskStoreReader } from '../use-cases/task-store.reader';
import {
    DOMAIN,
    factRow,
    FakeTaskBitrix,
    GROUP,
    MemoryFacts,
    rawTasks,
} from './task-store.fixture';

const STARTED = new Date('2026-12-27T00:30:00Z');
const END = new Date('2026-12-27T00:41:00Z');

const contextOf = (bitrix: FakeTaskBitrix): KpiTaskStorePassContext => ({
    domain: DOMAIN,
    portalId: 1n,
    groupId: GROUP,
    sync: null,
    reader: new KpiTaskStoreReader(bitrix, ETimeZone.EUROPE_MOSCOW),
    startedAt: STARTED,
    now: () => END,
});

describe('KpiTaskStoreFullPass (полная перечитка группы)', () => {
    it('пишет все задачи группы и только после успешного прохода удаляет пропавшие и строки чужой группы', async () => {
        const facts = new MemoryFacts([
            factRow(5),
            factRow(900), // удалена в Битриксе
            factRow(901, { groupId: 7 }), // строка чужой группы
        ]);
        const bitrix = new FakeTaskBitrix(rawTasks(120));
        const report = await new KpiTaskStoreFullPass(facts).run(
            contextOf(bitrix),
        );
        expect(report.failure).toBeUndefined();
        expect(report.read).toBe(120);
        expect(report.deleted).toBe(2);
        expect([...facts.rows.keys()].sort((a, b) => a - b)).toEqual(
            Array.from({ length: 120 }, (_, index) => index + 1),
        );
    });

    it('курсор — момент НАЧАЛА прохода минус 10 минут; отметки полной и открытых — конец; свежесть базы — начало; группа прохода', async () => {
        const facts = new MemoryFacts();
        const report = await new KpiTaskStoreFullPass(facts).run(
            contextOf(new FakeTaskBitrix(rawTasks(3))),
        );
        expect(report.marks).toEqual({
            groupId: GROUP,
            cursorChangedAt: new Date('2026-12-27T00:20:00Z'),
            fullLoadedAt: END,
            openReloadedAt: END,
            deltaAt: STARTED,
        });
    });

    it('первая загрузка, у всех строк не разобран статус — «ошибка», а не удачная пустая база', async () => {
        const facts = new MemoryFacts();
        const report = await new KpiTaskStoreFullPass(facts).run(
            contextOf(
                new FakeTaskBitrix(rawTasks(120, () => ({ realStatus: '' }))),
            ),
        );
        expect(report.failure).toBe(
            'у 120 строк ответа Битрикса не разобран номер или статус задачи — полная перечитка не удалила ни одной строки',
        );
        expect(report.marks).toEqual({});
        expect(facts.rows.size).toBe(0);
    });

    it('у части строк не разобран статус — ничего не удалено (неразобранная задача не «пропавшая»), отметок нет', async () => {
        const facts = new MemoryFacts([factRow(3), factRow(900)]);
        const report = await new KpiTaskStoreFullPass(facts).run(
            contextOf(
                new FakeTaskBitrix(
                    rawTasks(5, id => (id === 3 ? { realStatus: '' } : {})),
                ),
            ),
        );
        expect(report.failure).toContain(
            'у 1 строк ответа Битрикса не разобран',
        );
        expect(report.deleted).toBe(0);
        expect(report.marks).toEqual({});
        expect(facts.rows.has(3)).toBe(true);
        expect(facts.rows.has(900)).toBe(true);
    });

    it('сбой посередине (третья страница) — ничего не удалено, ошибка летит дальше', async () => {
        const facts = new MemoryFacts([factRow(900)]);
        const bitrix = new FakeTaskBitrix(rawTasks(150));
        bitrix.failOnCall = 3;
        await expect(
            new KpiTaskStoreFullPass(facts).run(contextOf(bitrix)),
        ).rejects.toThrow('Битрикс: таймаут');
        expect(facts.rows.has(900)).toBe(true);
    });

    it('пустая выгрузка при непустой базе — «ошибка», строки не удалены, отметок нет', async () => {
        const facts = new MemoryFacts([factRow(1), factRow(2)]);
        const report = await new KpiTaskStoreFullPass(facts).run(
            contextOf(new FakeTaskBitrix([])),
        );
        expect(report.failure).toContain('не увидела ни одной задачи');
        expect(report.marks).toEqual({});
        expect(facts.rows.size).toBe(2);
    });

    it('пустая группа и пустая база — удача (нечего удалять)', async () => {
        const facts = new MemoryFacts();
        const report = await new KpiTaskStoreFullPass(facts).run(
            contextOf(new FakeTaskBitrix([])),
        );
        expect(report.failure).toBeUndefined();
        expect(report.marks.fullLoadedAt).toEqual(END);
    });
});
