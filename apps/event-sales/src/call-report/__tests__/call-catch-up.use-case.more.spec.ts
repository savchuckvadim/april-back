import {
    emptyDurationBreakdown,
    queuedCallOperation,
    type CallCatchUpJobData,
    type CallCatchUpResult,
    type CallOperationState,
} from '@lib/call-lib/call-report/call-catch-up';
import { newScanResult } from '../scan/call-scan-result.util';
import type { CallReportScanResult } from '../scan/call-scan.types';
import {
    CATCH_UP_PORTAL_DISABLED_MESSAGE,
    catchUpResultOf,
    catchUpScanOptions,
} from '../use-cases/call-catch-up.util';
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

describe('CallCatchUpUseCase: запуск (run)', () => {
    it('итог содержит число поставленных', async () => {
        const { useCase } = makeDeps({
            scan: scanResult({ enqueued: 130, willTake: 130 }),
        });
        const state = await useCase.execute(RUN_JOB);
        expect(state.result).toMatchObject({
            mode: 'run',
            enqueued: 130,
            willTake: 130,
        });
    });
});

describe('CallCatchUpUseCase: отказы', () => {
    it('портал выключен — операция «не выполнена» с объяснением по-русски, скан не запускался', async () => {
        const { useCase, scan, written } = makeDeps({
            portal: { enabled: false },
        });
        const state = await useCase.execute(RUN_JOB);
        expect(scan.execute).not.toHaveBeenCalled();
        expect(state.status).toBe('error');
        expect(state.error).toBe(CATCH_UP_PORTAL_DISABLED_MESSAGE);
        expect(state.result).toBeNull();
        expect(written[written.length - 1].status).toBe('error');
    });

    it('сбой скана — словами, без текста исключения и кодов; исключение наружу не летит', async () => {
        const { useCase } = makeDeps({
            scan: new Error('QUERY_LIMIT_EXCEEDED ECONNRESET'),
        });
        const state = await useCase.execute(RUN_JOB);
        expect(state.status).toBe('error');
        expect(state.error).toContain('Догон не выполнен');
        expect(state.error).not.toContain('QUERY_LIMIT_EXCEEDED');
    });

    it('замок портала снимается и после успеха, и после отказа, и после сбоя', async () => {
        for (const options of [
            {},
            { portal: { enabled: false } },
            { scan: new Error('boom') },
        ]) {
            const { useCase, store } = makeDeps(options);
            await useCase.execute(RUN_JOB);
            expect(store.releaseCatchUpLock).toHaveBeenCalledWith(DOMAIN, OP);
        }
    });

    it('замок не снялся — операция всё равно завершается (он истечёт сам)', async () => {
        const { useCase } = makeDeps({ lockError: new Error('redis down') });
        await expect(useCase.execute(RUN_JOB)).resolves.toMatchObject({
            status: 'done',
        });
    });
});

describe('catchUpScanOptions / catchUpResultOf', () => {
    it('подсчёт и запуск различаются только режимом: у подсчёта нет ни лимита, ни карточек', () => {
        const options = catchUpScanOptions(COUNT_JOB, PORTAL as never);
        expect(options.dryRun).toBe(true);
        expect(options.maxPerRun).toBeUndefined();
        expect(options.createSmartItem).toBeUndefined();
    });

    it('не из ОП и вне списка сотрудников складываются в один счётчик', () => {
        const result = catchUpResultOf(
            COUNT_JOB,
            scanResult({ skippedNotSales: 5, skippedNotDemo: 7 }),
        );
        expect(result.skippedNotSales).toBe(12);
    });

    it('неполная выборка отдаётся как truncated: true; нет признака — false', () => {
        expect(
            catchUpResultOf(COUNT_JOB, scanResult({ truncated: true }))
                .truncated,
        ).toBe(true);
        expect(
            catchUpResultOf(COUNT_JOB, scanResult({ truncated: undefined }))
                .truncated,
        ).toBe(false);
    });

    it('раскладка пустая, когда ничего не взято', () => {
        expect(
            catchUpResultOf(
                COUNT_JOB,
                scanResult({
                    willTake: 0,
                    willTakeByDuration: emptyDurationBreakdown(),
                }),
            ).willTakeByDuration,
        ).toEqual(emptyDurationBreakdown());
    });
});
