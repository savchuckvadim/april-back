import {
    queuedCallOperation,
    type CallCatchUpJobData,
    type CallCatchUpResult,
    type CallOperationState,
} from '@lib/call-lib/call-report/call-catch-up';
import { newScanResult } from '../scan/call-scan-result.util';
import type { CallReportScanResult } from '../scan/call-scan.types';
import { CATCH_UP_MAX_ROWS } from '../use-cases/call-catch-up.util';
import { CallCatchUpUseCase } from '../use-cases/call-catch-up.use-case';

const DOMAIN = 'gsr.bitrix24.ru';

const OP = '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f';

const COUNT_JOB: CallCatchUpJobData = {
    operationId: OP,
    domain: DOMAIN,
    mode: 'count',
    dateFrom: '2026-11-02',
    dateTo: '2026-11-27',
};

const RUN_JOB: CallCatchUpJobData = {
    ...COUNT_JOB,
    mode: 'run',
    maxCalls: 130,
    createSmartItem: true,
};

const PORTAL = {
    enabled: true,
    minDurationSec: 69,
    allowedUserIds: [39, 323, 557, 327, 35, 33],
    salesOnly: true,
    createSmartEnabled: true,
};

const scanResult = (
    overrides: Partial<CallReportScanResult> = {},
): CallReportScanResult => ({
    ...newScanResult(DOMAIN, 551, { truncated: false, totalByFilter: 551 }),
    alreadyProcessed: 356,
    willTake: 133,
    takenByClientCard: 120,
    resolvedDeal: 95,
    willTakeByDuration: {
        upTo3Min: 90,
        from3to10Min: 25,
        from10to25Min: 12,
        from25Min: 6,
    },
    ...overrides,
});

const makeDeps = (
    options: {
        portal?: Record<string, unknown>;
        scan?: CallReportScanResult | Error;
        lockError?: Error;
    } = {},
) => {
    const written: CallOperationState<CallCatchUpResult>[] = [];
    const store = {
        read: jest
            .fn()
            .mockResolvedValue(
                queuedCallOperation<CallCatchUpResult>(
                    { operationId: OP, kind: 'catch_up', domain: DOMAIN },
                    new Date(),
                ),
            ),
        write: jest.fn((state: CallOperationState<CallCatchUpResult>) => {
            written.push(state);
            return Promise.resolve(state);
        }),
        releaseCatchUpLock: options.lockError
            ? jest.fn().mockRejectedValue(options.lockError)
            : jest.fn().mockResolvedValue(undefined),
    };
    const scan = {
        execute:
            options.scan instanceof Error
                ? jest.fn().mockRejectedValue(options.scan)
                : jest.fn().mockResolvedValue(options.scan ?? scanResult()),
    };
    const settings = {
        resolve: jest.fn().mockResolvedValue({ ...PORTAL, ...options.portal }),
    };
    const useCase = new CallCatchUpUseCase(
        store as never,
        scan as never,
        settings as never,
    );
    return { useCase, store, scan, settings, written };
};

describe('CallCatchUpUseCase: подсчёт (count)', () => {
    it('зовёт скан с настройками ПОРТАЛА и окном по датам, в режиме подсчёта, без лимита', async () => {
        const { useCase, scan, settings } = makeDeps();
        await useCase.execute(COUNT_JOB);
        expect(settings.resolve).toHaveBeenCalledWith(DOMAIN);
        expect(scan.execute).toHaveBeenCalledWith(DOMAIN, {
            minDurationSec: 69,
            sinceIso: '2026-11-01T20:59:59.000Z',
            untilIso: '2026-11-27T21:00:00.000Z',
            allowedUserIds: [39, 323, 557, 327, 35, 33],
            salesOnly: true,
            maxRows: CATCH_UP_MAX_ROWS,
            dryRun: true,
        });
    });

    it('итог: счётчики и раскладка по длительности; «идёт» записано раньше «готово»', async () => {
        const { useCase, written } = makeDeps();
        const state = await useCase.execute(COUNT_JOB);
        expect(written.map(item => item.status)).toEqual(['running', 'done']);
        expect(state.status).toBe('done');
        expect(state.error).toBeNull();
        expect(state.result).toMatchObject({
            mode: 'count',
            dateFrom: '2026-11-02',
            dateTo: '2026-11-27',
            found: 551,
            alreadyProcessed: 356,
            willTake: 133,
            takenByClientCard: 120,
            resolvedDeal: 95,
            enqueued: 0,
            truncated: false,
            reconciliation: null,
            willTakeByDuration: {
                upTo3Min: 90,
                from3to10Min: 25,
                from10to25Min: 12,
                from25Min: 6,
            },
        });
    });
});

describe('CallCatchUpUseCase: запуск (run)', () => {
    it('ставит не больше maxCalls и берёт настройки портала; лимита подсчёта (dryRun) нет; алерты РОПу по прошлым звонкам выключены', async () => {
        const { useCase, scan } = makeDeps();
        await useCase.execute(RUN_JOB);
        const [, options] = scan.execute.mock.calls[0] as [
            string,
            Record<string, unknown>,
        ];
        expect(options).toMatchObject({
            maxPerRun: 130,
            minDurationSec: 69,
            allowedUserIds: PORTAL.allowedUserIds,
            salesOnly: true,
            skipAlerts: true,
        });
        expect(options).not.toHaveProperty('dryRun');
    });

    it('граница dateTo уходит в окно: конец — полночь следующих суток по Москве', async () => {
        const { useCase, scan } = makeDeps();
        await useCase.execute({ ...RUN_JOB, dateTo: '2026-11-29' });
        expect((scan.execute.mock.calls as unknown[][])[0][1]).toMatchObject({
            untilIso: '2026-11-29T21:00:00.000Z',
        });
    });

    it('карточки при догоне по умолчанию НЕ создаются: разбор только в базу (skipCard)', async () => {
        const { useCase, scan } = makeDeps();
        await useCase.execute({ ...RUN_JOB, createSmartItem: undefined });
        expect((scan.execute.mock.calls as unknown[][])[0][1]).toMatchObject({
            createSmartItem: false,
            skipCard: true,
        });
    });

    it('карточки включены запросом — создаются; настройка портала «карточки выключены» главнее запроса', async () => {
        const withCards = makeDeps();
        await withCards.useCase.execute({ ...RUN_JOB, createSmartItem: true });
        expect(
            (withCards.scan.execute.mock.calls as unknown[][])[0][1],
        ).toMatchObject({
            createSmartItem: true,
            skipCard: false,
        });

        const portalOff = makeDeps({ portal: { createSmartEnabled: false } });
        await portalOff.useCase.execute({ ...RUN_JOB, createSmartItem: true });
        expect(
            (portalOff.scan.execute.mock.calls as unknown[][])[0][1],
        ).toMatchObject({
            createSmartItem: false,
            skipCard: true,
        });
    });

    it('список сотрудников портала не задан — весь отдел продаж (undefined)', async () => {
        const { useCase, scan } = makeDeps({
            portal: { allowedUserIds: null },
        });
        await useCase.execute(RUN_JOB);
        expect((scan.execute.mock.calls as unknown[][])[0][1]).toMatchObject({
            allowedUserIds: undefined,
        });
    });

    it('сверка с телефонией едет в итог подсчёта как есть', async () => {
        const reconciliation = {
            total: {
                telephony: 551,
                transcribed: 356,
                analyzed: 317,
                notSalesTalk: 39,
                queued: 0,
                processing: 0,
                error: 0,
                missing: 195,
            },
            byDuration: {},
            missingTotal: 195,
            missingCalls: [],
        };
        const { useCase } = makeDeps({
            scan: scanResult({ reconciliation: reconciliation as never }),
        });
        const state = await useCase.execute(COUNT_JOB);
        expect(state.result?.reconciliation).toEqual(reconciliation);
    });
});
