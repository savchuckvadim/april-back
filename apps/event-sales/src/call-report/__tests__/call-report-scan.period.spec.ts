import { VoximplantCallsService } from '../services/voximplant-calls.service';
import { activityOf, DOMAIN, makeScanDeps, row } from './call-scan.fixture';

jest.mock('../services/voximplant-calls.service');

const MockedVoximplant = VoximplantCallsService as jest.MockedClass<
    typeof VoximplantCallsService
>;

describe('CallReportScanUseCase: окно по датам для догона за период', () => {
    afterEach(() => jest.clearAllMocks());

    it('sinceIso и untilIso уходят в запрос телефонии как есть (windowHours при этом не действует)', async () => {
        const { useCase, findRecentCalls } = makeScanDeps(MockedVoximplant, {
            rows: [],
        });
        await useCase.execute(DOMAIN, {
            windowHours: 1,
            sinceIso: '2026-11-01T20:59:59.000Z',
            untilIso: '2026-11-27T21:00:00.000Z',
        });
        expect(findRecentCalls).toHaveBeenCalledWith(
            expect.objectContaining({
                sinceIso: '2026-11-01T20:59:59.000Z',
                untilIso: '2026-11-27T21:00:00.000Z',
            }),
        );
    });

    it('обход по расписанию верхней границы не передаёт, нижняя — «сейчас минус окно»', async () => {
        const { useCase, findRecentCalls } = makeScanDeps(MockedVoximplant, {
            rows: [],
        });
        const before = Date.now();
        await useCase.execute(DOMAIN, { windowHours: 24 });
        const params = (findRecentCalls.mock.calls as unknown[][])[0][0] as {
            sinceIso: string;
            untilIso?: string;
        };
        expect(params.untilIso).toBeUndefined();
        const since = Date.parse(params.sinceIso);
        expect(since).toBeGreaterThanOrEqual(before - 24 * 3_600_000);
        expect(since).toBeLessThanOrEqual(Date.now() - 24 * 3_600_000);
    });

    it('maxRows едет в запрос как есть', async () => {
        const { useCase, findRecentCalls } = makeScanDeps(MockedVoximplant, {
            rows: [],
        });
        await useCase.execute(DOMAIN, { maxRows: 20_000 });
        expect(findRecentCalls).toHaveBeenCalledWith(
            expect.objectContaining({ maxRows: 20_000 }),
        );
    });
});

describe('CallReportScanUseCase: режим подсчёта (dryRun)', () => {
    afterEach(() => jest.clearAllMocks());

    it('ничего не бронирует и не ставит в очередь, лимит прохода не действует', async () => {
        const { useCase, store, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101), row(102), row(103)],
        });
        const result = await useCase.execute(DOMAIN, {
            dryRun: true,
            maxPerRun: 1,
        });
        expect(result.willTake).toBe(3);
        expect(result.enqueued).toBe(0);
        expect(store.claimQueued).not.toHaveBeenCalled();
        expect(store.releaseQueued).not.toHaveBeenCalled();
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('те же правила отбора: занятые, не сделки, без записи, не из ОП, слишком свежие не считаются в «возьмётся»', async () => {
        const fresh = row(105, {
            CALL_START_DATE: new Date(Date.now() - 60_000).toISOString(),
            CALL_DURATION: 30,
        });
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [
                row(101),
                row(102),
                row(103),
                row(104, { PORTAL_USER_ID: 999 }),
                fresh,
                row(106),
            ],
            busy: [`${DOMAIN}:101`],
            activityById: {
                102: activityOf(3, 1),
                103: activityOf(2, 555, false),
                106: activityOf(2, 556),
            },
            settings: { CALL_SCAN_SETTLE_MINUTES: '10' },
        });
        const result = await useCase.execute(DOMAIN, { dryRun: true });
        expect(result).toMatchObject({
            found: 6,
            alreadyProcessed: 1,
            skippedNonDeal: 1,
            skippedNoAudio: 1,
            skippedNotSales: 1,
            skippedTooFresh: 1,
            willTake: 1,
            enqueued: 0,
        });
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });
});
