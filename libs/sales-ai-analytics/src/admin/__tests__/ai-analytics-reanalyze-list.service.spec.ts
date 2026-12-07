import { reanalysisListRunKey } from '../../contracts/reanalysis-list.types';
import {
    AiAnalyticsReanalyzeListService,
    REANALYZE_LIST_MESSAGES,
} from '../services/ai-analytics-reanalyze-list.service';
import {
    AiAnalyticsReanalyzeService,
    REANALYZE_MESSAGES,
} from '../services/ai-analytics-reanalyze.service';

/**
 * Админ-сервис переразбора по списку: постановка той же джобы с явным
 * списком (ключ прогона в ответе, повторы номеров — один раз), честный
 * отказ без очереди и с негодным списком, статус по ключу списка. Панель
 * запуска прогоны по списку за переразбор истории не считает.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const IDS = ['71869', '71902'];
const RUN_KEY = reanalysisListRunKey(IDS);

const runStatus = (over: Record<string, unknown> = {}) => ({
    domain: DOMAIN,
    from: '',
    to: '',
    userIds: null,
    dryRun: false,
    promptVersion: 'focus-v3.4-2026-11-20',
    series: '2026-06-25',
    part: 1,
    candidates: 2,
    done: 2,
    failed: 0,
    skipped: 0,
    skippedBy: {
        foreignDomain: 0,
        noTranscription: 0,
        noAnalysis: 0,
        noActive: 0,
        doneInRun: 0,
    },
    tokens: 2400,
    price: 3.6,
    startedAt: '2026-12-03T18:00:00.000Z',
    updatedAt: '2026-12-03T18:05:00.000Z',
    finished: true,
    lastError: null,
    timeBudgetHit: false,
    continuedWith: null,
    estimate: null,
    runKey: RUN_KEY,
    transcriptionIds: IDS,
    ...over,
});

const raw = (over: Record<string, unknown>) => ({
    id: '1',
    type: 'call-report-reanalysis-run',
    domain: DOMAIN,
    periodKey: RUN_KEY,
    managerId: null,
    status: 'done',
    createdAt: new Date('2026-12-03T18:05:00.000Z'),
    tokensCount: 0,
    price: 0,
    userResult: runStatus(),
    ...over,
});

describe('AiAnalyticsReanalyzeListService.run', () => {
    it('с очередью — джоба CALL_REPORT_REANALYZE части 1 со списком без повторов и ведущих нулей; у dryRun ключ статуса с :dry', async () => {
        const dispatch = jest.fn().mockResolvedValue({ id: undefined });
        const service = new AiAnalyticsReanalyzeListService(
            {} as never,
            { dispatch } as never,
        );
        const result = await service.run({
            domain: DOMAIN,
            transcriptionIds: [...IDS, '071869'],
            dryRun: true,
            requestedBy: 'admin',
        });

        const jobId = `call-report-reanalyze:${DOMAIN}:${RUN_KEY}:dry-run:part-1`;
        expect(dispatch).toHaveBeenCalledWith(
            'call-report',
            'call-report-reanalyze',
            {
                domain: DOMAIN,
                transcriptionIds: IDS,
                quota: 300,
                dryRun: true,
                part: 1,
                requestedBy: 'admin',
            },
            jobId,
            expect.objectContaining({ attempts: 1, removeOnComplete: true }),
        );
        expect(result).toEqual({
            domain: DOMAIN,
            runKey: `${RUN_KEY}:dry`,
            transcriptionIds: IDS,
            dryRun: true,
            dispatched: true,
            jobId,
            reason: null,
            quota: 300,
            callTypes: [],
        });

        // Боевой запуск — ключ статуса без окончания, jobId — run.
        await expect(
            service.run({ domain: DOMAIN, transcriptionIds: IDS }),
        ).resolves.toMatchObject({
            runKey: RUN_KEY,
            jobId: `call-report-reanalyze:${DOMAIN}:${RUN_KEY}:run:part-1`,
        });
    });

    it('без очереди — отказ «не подключено»; пустой или длиннее 50 список — отказ без постановки', async () => {
        const unwired = new AiAnalyticsReanalyzeListService({} as never);
        await expect(
            unwired.run({ domain: DOMAIN, transcriptionIds: IDS }),
        ).resolves.toMatchObject({
            dispatched: false,
            jobId: null,
            reason: REANALYZE_MESSAGES.runNotWired,
            runKey: RUN_KEY,
        });

        const dispatch = jest.fn();
        const wired = new AiAnalyticsReanalyzeListService(
            {} as never,
            { dispatch } as never,
        );
        const tooMany = Array.from({ length: 51 }, (_, i) => String(i + 1));
        for (const transcriptionIds of [[], tooMany]) {
            await expect(
                wired.run({ domain: DOMAIN, transcriptionIds }),
            ).resolves.toMatchObject({
                dispatched: false,
                reason: REANALYZE_LIST_MESSAGES.badList,
            });
        }
        expect(dispatch).not.toHaveBeenCalled();
    });
});

describe('AiAnalyticsReanalyzeListService.status', () => {
    it('статус — активная запись ключа списка; замещённые и чужие ключи пропускаются', async () => {
        const store = {
            readRaw: jest
                .fn()
                .mockResolvedValue([
                    raw({ id: '3', periodKey: '2026-09-01..2026-09-30' }),
                    raw({ id: '2', status: 'superseded' }),
                    raw({ id: '4', userResult: { что: 'угодно' } }),
                    raw({ id: '1' }),
                ]),
        };
        const service = new AiAnalyticsReanalyzeListService(
            store as never,
            { dispatch: jest.fn() } as never,
        );

        const result = await service.status(DOMAIN, RUN_KEY);

        expect(store.readRaw).toHaveBeenCalledWith(DOMAIN, [
            'call-report-reanalysis-run',
        ]);
        expect(result).toEqual({
            domain: DOMAIN,
            runKey: RUN_KEY,
            run: runStatus(),
            runRecordId: '1',
            runAvailable: true,
            hint: REANALYZE_LIST_MESSAGES.hint,
        });
    });

    it('прогона не было — run null', async () => {
        const store = { readRaw: jest.fn().mockResolvedValue([]) };
        const service = new AiAnalyticsReanalyzeListService(store as never);
        await expect(service.status(DOMAIN, RUN_KEY)).resolves.toMatchObject({
            run: null,
            runRecordId: null,
            runAvailable: false,
        });
    });
});

describe('AiAnalyticsReanalyzeService.latest и прогоны по списку', () => {
    it('панель запуска берёт последний прогон периода, свежий прогон по списку не в счёт', async () => {
        const period = runStatus({
            from: '2026-09-01',
            to: '2026-09-30',
            runKey: undefined,
            transcriptionIds: undefined,
            updatedAt: '2026-12-01T10:00:00.000Z',
        });
        const store = {
            readRaw: jest.fn().mockResolvedValue([
                raw({ id: '1', userResult: runStatus() }),
                raw({
                    id: '2',
                    periodKey: '2026-09-01..2026-09-30',
                    userResult: period,
                }),
            ]),
        };
        const service = new AiAnalyticsReanalyzeService(store as never);
        await expect(service.latest(DOMAIN)).resolves.toEqual(period);
    });
});
