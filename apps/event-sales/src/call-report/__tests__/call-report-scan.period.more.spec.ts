import { Logger } from '@nestjs/common';
import { VoximplantCallsService } from '../services/voximplant-calls.service';
import {
    SALES_BASE_CATEGORY,
    type FakeDeal,
} from '../scan/__tests__/call-scan-bitrix.fake';
import { activityOf, DOMAIN, makeScanDeps, row } from './call-scan.fixture';

jest.mock('../services/voximplant-calls.service');

const MockedVoximplant = VoximplantCallsService as jest.MockedClass<
    typeof VoximplantCallsService
>;

const ALL_CALLS = {
    CALL_SCAN_CLIENT_CARD_MODE: 'on',
    CALL_SCAN_SETTLE_MINUTES: '0',
};

const DEAL: FakeDeal = {
    ID: 700,
    COMPANY_ID: '22',
    CATEGORY_ID: SALES_BASE_CATEGORY,
    CLOSED: 'N',
    ASSIGNED_BY_ID: '7',
    DATE_MODIFY: '2026-11-20T10:00:00+03:00',
};

describe('CallReportScanUseCase: режим подсчёта (dryRun)', () => {
    afterEach(() => jest.clearAllMocks());

    it('раскладка «возьмётся» по длительности: до 3 минут, 3–10, 10–25, от 25', async () => {
        const durations = [60, 179, 180, 599, 600, 1499, 1500, 2280];
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: durations.map((sec, index) =>
                row(200 + index, { CALL_DURATION: sec }),
            ),
        });
        const result = await useCase.execute(DOMAIN, { dryRun: true });
        expect(result.willTakeByDuration).toEqual({
            upTo3Min: 2,
            from3to10Min: 2,
            from10to25Min: 2,
            from25Min: 2,
        });
        expect(result.willTake).toBe(8);
    });

    it('запросы Битрикса на проверку дел идут (без них не посчитать), записей в Битрикс нет', async () => {
        const { useCase, getAllFresh } = makeScanDeps(MockedVoximplant, {
            rows: [row(101), row(102)],
        });
        await useCase.execute(DOMAIN, { dryRun: true });
        expect(getAllFresh).toHaveBeenCalledTimes(2);
    });

    it('все звонки сотрудников: берутся и со сделкой, и без; считаются «не из сделки и лида» и «со сделкой»', async () => {
        const { useCase, dispatcher, getList } = makeScanDeps(
            MockedVoximplant,
            {
                rows: [row(101), row(102)],
                activityById: {
                    101: activityOf(4, 22),
                    102: activityOf(4, 99),
                },
                bitrix: { deals: [DEAL] },
                settings: ALL_CALLS,
            },
        );
        const result = await useCase.execute(DOMAIN, { dryRun: true });
        expect(result).toMatchObject({
            willTake: 2,
            takenByClientCard: 2,
            resolvedDeal: 1,
            skippedNonDeal: 0,
            enqueued: 0,
        });
        expect(getList).toHaveBeenCalledTimes(2);
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    describe('сверка с телефонией', () => {
        const reconciliation = {
            total: { telephony: 3 },
            byDuration: {},
            missingTotal: 1,
            missingCalls: [],
        };

        it('подсчёт отдаёт сверке выбранных сотрудников и решение скана по каждому звонку', async () => {
            const reconciler = {
                build: jest.fn().mockResolvedValue(reconciliation),
            };
            const fresh = row(105, {
                CALL_START_DATE: new Date(Date.now() - 60_000).toISOString(),
                CALL_DURATION: 30,
            });
            const { useCase } = makeScanDeps(MockedVoximplant, {
                rows: [
                    row(101),
                    row(102),
                    row(103),
                    fresh,
                    row(106, { CRM_ACTIVITY_ID: undefined }),
                    row(107, { PORTAL_USER_ID: 999 }),
                ],
                busy: [`${DOMAIN}:101`],
                activityById: {
                    102: activityOf(3, 1),
                    103: activityOf(2, 555, false),
                },
                settings: { CALL_SCAN_SETTLE_MINUTES: '10' },
                reconciler,
            });
            const result = await useCase.execute(DOMAIN, { dryRun: true });

            expect(result.reconciliation).toEqual(reconciliation);
            const [domain, rows, outcomes] = reconciler.build.mock.calls[0] as [
                string,
                { CALL_ID: string }[],
                Map<string, unknown>,
            ];
            expect(domain).toBe(DOMAIN);
            // Чужой сотрудник (999) в сверку не входит; звонок без дела — входит.
            expect(rows.map(item => item.CALL_ID)).toEqual([
                'call_101',
                'call_102',
                'call_103',
                'call_105',
                'call_106',
            ]);
            expect(Object.fromEntries(outcomes)).toEqual({
                call_101: { kind: 'busy' },
                call_102: {
                    kind: 'skipped',
                    reason: 'nonDeal',
                    ownerKind: 'contact',
                },
                call_103: {
                    kind: 'skipped',
                    reason: 'noAudio',
                    ownerKind: 'deal',
                },
                call_105: { kind: 'tooFresh' },
            });
        });

        it('взятый звонок попадает в решения как «возьмётся» с видом владельца дела', async () => {
            const reconciler = {
                build: jest.fn().mockResolvedValue(reconciliation),
            };
            const { useCase } = makeScanDeps(MockedVoximplant, {
                rows: [row(101)],
                reconciler,
            });
            await useCase.execute(DOMAIN, { dryRun: true });
            const outcomes = (
                reconciler.build.mock.calls as unknown[][]
            )[0][2] as Map<string, unknown>;
            expect(outcomes.get('call_101')).toEqual({
                kind: 'taken',
                ownerKind: 'deal',
            });
        });

        it('запуск (не подсчёт) сверку не строит', async () => {
            const reconciler = {
                build: jest.fn().mockResolvedValue(reconciliation),
            };
            const { useCase } = makeScanDeps(MockedVoximplant, {
                rows: [row(101)],
                reconciler,
            });
            const result = await useCase.execute(DOMAIN);
            expect(reconciler.build).not.toHaveBeenCalled();
            expect(result.reconciliation).toBeUndefined();
        });

        it('сбой сверки подсчёт не роняет: счётчики есть, сверки нет, в журнале предупреждение', async () => {
            const warn = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => undefined);
            const reconciler = {
                build: jest.fn().mockRejectedValue(new Error('db down')),
            };
            const { useCase } = makeScanDeps(MockedVoximplant, {
                rows: [row(101)],
                reconciler,
            });
            const result = await useCase.execute(DOMAIN, { dryRun: true });
            expect(result.willTake).toBe(1);
            expect(result.reconciliation).toBeUndefined();
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('db down'),
            );
            warn.mockRestore();
        });
    });

    it('строка журнала: «Подсчёт скана … возьмётся N»', async () => {
        const log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [row(101)],
        });
        await useCase.execute(DOMAIN, { dryRun: true });
        const line = log.mock.calls
            .map(call => String(call[0]))
            .find(text => text.startsWith('Подсчёт скана '));
        expect(line).toContain('возьмётся 1');
        log.mockRestore();
    });

    it('запуск (не подсчёт): те же счётчики «возьмётся» считаются по поставленным в очередь', async () => {
        const { useCase } = makeScanDeps(MockedVoximplant, {
            rows: [
                row(101, { CALL_DURATION: 700 }),
                row(102, { CALL_DURATION: 60 }),
            ],
        });
        const result = await useCase.execute(DOMAIN);
        expect(result.willTake).toBe(2);
        expect(result.enqueued).toBe(2);
        expect(result.willTakeByDuration).toMatchObject({
            upTo3Min: 1,
            from10to25Min: 1,
        });
    });

    it('запуск с лимитом: берёт не больше maxCalls, самые старые первыми (порядок телефонии)', async () => {
        const { useCase, dispatcher } = makeScanDeps(MockedVoximplant, {
            rows: [row(101), row(102), row(103)],
        });
        const result = await useCase.execute(DOMAIN, { maxPerRun: 2 });
        expect(result.enqueued).toBe(2);
        const taken = (dispatcher.dispatch.mock.calls as unknown[][]).map(
            call => (call[2] as { activityId: number }).activityId,
        );
        expect(taken).toEqual([101, 102]);
    });
});
