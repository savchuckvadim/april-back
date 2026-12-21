import {
    enumerateIsoDays,
    shiftIsoDay,
    type KpiDaySyncState,
    type KpiEventFactRecord,
} from '@lib/kpi-day-store';
import { buildReportColumnsPlan } from '../../report/lib/report-columns-plan.util';
import {
    resolveReportViewOptions,
    type ReportViewOptions,
} from '../../report/lib/report-view-options';
import {
    toReportCounts,
    type DayStoreReportCounts,
} from '../lib/day-store-report-counts.util';
import { buildStoredReport } from '../lib/stored-report.util';
import {
    DayStoreCheckService,
    type DayStoreCheckInput,
} from '../services/day-store-check.service';
import {
    DAY_STORE_DEPARTAMENT,
    DAY_STORE_LIST_FIELDS,
    dayStorePortalModel,
} from './day-store.fixture';

const DOMAIN = 'april-garant.bitrix24.ru';
/** 20.12.2026 12:00 по Москве. */
const NOW = new Date('2026-12-20T09:00:00Z');
const DAY = '2026-12-14';

const fact = (
    elementId: number,
    eventType: string,
    eventAction: string,
    overrides: Partial<KpiEventFactRecord> = {},
): KpiEventFactRecord => ({
    elementId,
    eventAt: `${DAY} 10:00:00`,
    eventDay: DAY,
    planDay: null,
    responsibleId: 7,
    eventType,
    eventAction,
    clientType: null,
    tags: [],
    companyId: null,
    leadId: null,
    dealId: null,
    ...overrides,
});

const FACTS = [fact(1, 'call', 'done'), fact(2, 'xo', 'done')];
const PLANNED = [
    fact(3, 'call', 'plan', { planDay: DAY, eventDay: '2026-12-01' }),
];

/** Полная загрузка дня, начатая после его конца (03:00 по Москве следующего дня). */
const readyState = (day: string): KpiDaySyncState => ({
    day,
    source: 'events',
    status: 'ok',
    rowsCount: 1,
    syncedAt: new Date(`${shiftIsoDay(day, 1)}T00:00:00Z`),
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
});

const USER_IDS = DAY_STORE_DEPARTAMENT.map(user => user.ID);

const readyRange = (from: string, to: string): KpiDaySyncState[] =>
    enumerateIsoDays(from, to).map(readyState);

const baselineOf = (view: ReportViewOptions): DayStoreReportCounts =>
    toReportCounts(
        buildStoredReport(
            USER_IDS,
            buildReportColumnsPlan(
                DAY_STORE_LIST_FIELDS,
                resolveReportViewOptions(view),
            ),
            { events: FACTS, planned: PLANNED },
        ),
    );

const input = (
    overrides: Partial<DayStoreCheckInput> = {},
): DayStoreCheckInput => ({
    domain: DOMAIN,
    from: DAY,
    to: DAY,
    userIds: USER_IDS,
    view: {},
    baseline: baselineOf({}),
    truncated: [],
    ...overrides,
});

const setup = (states: KpiDaySyncState[] = readyRange('2026-09-01', DAY)) => {
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({ PortalModel: dayStorePortalModel() }),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const facts = {
        findByEventDays: jest.fn(() => Promise.resolve(FACTS)),
        findByPlanDays: jest.fn(() => Promise.resolve(PLANNED)),
    };
    const syncs = {
        listRange: jest.fn(() => Promise.resolve(states)),
        setCheckResult: jest.fn(() => Promise.resolve()),
    };
    const service = new DayStoreCheckService(
        pbx as never,
        portals as never,
        facts as never,
        syncs as never,
    );
    return { service, pbx, portals, facts, syncs };
};

describe('DayStoreCheckService', () => {
    it('ночная самопроверка: итог в журнал и в состояние дня (период — один день)', async () => {
        const { service, syncs } = setup();
        const result = await service.check(input(), NOW, {
            writeCheckResult: true,
        });
        expect(result?.mismatched).toBe(0);
        expect(result?.matchedNonZero).toBeGreaterThan(0);
        expect(syncs.setCheckResult).toHaveBeenCalledWith(
            1n,
            DAY,
            'events',
            expect.objectContaining({
                mismatched: 0,
                from: DAY,
                notes: [],
            }) as Record<string, unknown>,
        );
    });

    it('сверка из отчёта пользователя — итог только в журнал, не в состояние дня', async () => {
        const { service, syncs } = setup();
        const result = await service.check(input(), NOW);
        expect(result?.mismatched).toBe(0);
        expect(syncs.setCheckResult).not.toHaveBeenCalled();
    });

    it('находит расхождение и показывает его в образце', async () => {
        const baseline = baselineOf({});
        baseline.users['7'].call_done = 5;
        const { service } = setup();
        const result = await service.check(input({ baseline }), NOW);
        expect(result?.mismatched).toBe(1);
        expect(result?.sample).toEqual(['сотрудник 7 call_done: 5 → 2']);
    });

    it('период задевает сегодня — не сверяется, база не читается', async () => {
        const { service, portals } = setup();
        const result = await service.check(
            input({ from: '2026-12-14', to: '2026-12-20' }),
            NOW,
        );
        expect(result).toBeNull();
        expect(portals.requirePortalId).not.toHaveBeenCalled();
    });

    it('день загружен только во время самого дня (до ночной перечитки) — не готов, сверки нет', async () => {
        const states = readyRange('2026-09-01', '2026-12-13');
        states.push({
            ...readyState(DAY),
            syncedAt: new Date('2026-12-14T15:00:00Z'),
        });
        const { service, facts } = setup(states);
        expect(await service.check(input(), NOW)).toBeNull();
        expect(facts.findByEventDays).not.toHaveBeenCalled();
    });

    it('день с ошибкой или без загрузки — сверки нет, без исключения', async () => {
        const { service } = setup([{ ...readyState(DAY), status: 'error' }]);
        await expect(service.check(input(), NOW)).resolves.toBeNull();
    });

    it('«К исполнению» без готовых 90 дней истории — исключается с пояснением', async () => {
        const { service, facts, syncs } = setup(readyRange('2026-12-01', DAY));
        const view: ReportViewOptions = { dueEnabled: true };
        const result = await service.check(
            input({ view, baseline: baselineOf(view) }),
            NOW,
            { writeCheckResult: true },
        );
        expect(result?.skipped.columns).toBeGreaterThan(0);
        expect(facts.findByPlanDays).not.toHaveBeenCalled();
        expect(syncs.setCheckResult).toHaveBeenCalledWith(
            1n,
            DAY,
            'events',
            expect.objectContaining({
                notes: [expect.stringContaining('К исполнению') as string],
            }) as Record<string, unknown>,
        );
    });

    it('«К исполнению» с готовой историей за 90 дней — сверяется', async () => {
        const { service, facts } = setup(readyRange('2026-09-01', DAY));
        const view: ReportViewOptions = { dueEnabled: true };
        const result = await service.check(
            input({ view, baseline: baselineOf(view) }),
            NOW,
        );
        expect(result?.skipped.columns).toBe(0);
        expect(result?.mismatched).toBe(0);
        // В выборку — и #<bitrixId> пунктов «план» (11) и «перенос» (15).
        expect(facts.findByPlanDays).toHaveBeenCalledWith(
            expect.objectContaining({ from: DAY, to: DAY }),
            ['plan', 'pound', '#11', '#15'],
        );
    });

    it('неполные ячейки старого отчёта не сравниваются и считаются в пропущенных', async () => {
        const baseline = baselineOf({});
        baseline.users['7'].call_done = 99;
        const { service } = setup();
        const result = await service.check(
            input({ baseline, truncated: ['7:call_done'] }),
            NOW,
        );
        expect(result?.mismatched).toBe(0);
        expect(result?.skipped.truncated).toBe(1);
    });

    it('пустое хранилище не роняет сверку: всё ненулевое — расхождения', async () => {
        const { service, facts } = setup();
        facts.findByEventDays.mockResolvedValue([]);
        const result = await service.check(input(), NOW);
        expect(result?.mismatched).toBeGreaterThan(0);
    });

    it('ошибка внутри сверки не пробрасывается', async () => {
        const { service, portals } = setup();
        portals.requirePortalId.mockRejectedValue(new Error('нет портала'));
        await expect(service.check(input(), NOW)).resolves.toBeNull();
    });
});
