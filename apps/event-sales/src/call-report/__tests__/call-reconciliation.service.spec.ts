import { Logger } from '@nestjs/common';
import type { CallScanOutcomes } from '../scan/call-scan-outcome';
import { CallReconciliationService } from '../services/call-reconciliation.service';

const DOMAIN = 'gsr.bitrix24.ru';

const call = (activityId: number | undefined, durationSec: number) => ({
    CALL_ID: `call_${activityId ?? 'x'}`,
    CRM_ACTIVITY_ID: activityId,
    PORTAL_USER_ID: 323,
    CALL_DURATION: durationSec,
    CALL_START_DATE: '2026-11-25T11:47:00+03:00',
});

const stateOf = (id: string, activityId: number, status: string) => ({
    id,
    activityId: String(activityId),
    status,
    callStartedAt: null,
    durationSec: null,
    userId: null,
    updatedAt: null,
});

const make = (options: {
    states?: ReturnType<typeof stateOf>[];
    records?: Record<string, unknown>[];
    irrelevantConfidence?: number;
}) => {
    const byActivity = jest
        .fn()
        .mockResolvedValue(
            new Map(
                (options.states ?? []).map(
                    item => [item.activityId, item] as const,
                ),
            ),
        );
    const findByTranscriptionIds = jest
        .fn()
        .mockResolvedValue(options.records ?? []);
    const resolve = jest.fn().mockResolvedValue({
        irrelevantConfidence: options.irrelevantConfidence ?? 0.7,
    });
    const service = new CallReconciliationService(
        { byActivity } as never,
        { findByTranscriptionIds } as never,
        { resolve } as never,
    );
    return { service, byActivity, findByTranscriptionIds, resolve };
};

const NO_OUTCOMES: CallScanOutcomes = new Map();

describe('CallReconciliationService: сверка с телефонией', () => {
    afterEach(() => jest.restoreAllMocks());

    it('состояния строк берутся одним запросом по номерам дел; звонки без дела в запрос не идут', async () => {
        const { service, byActivity } = make({});
        await service.build(
            DOMAIN,
            [call(1, 100), call(undefined, 50), call(3, 200)] as never,
            NO_OUTCOMES,
        );
        expect(byActivity).toHaveBeenCalledTimes(1);
        expect(byActivity).toHaveBeenCalledWith(DOMAIN, [1, 3]);
    });

    it('итоги по готовым расшифровкам: разобрано и «не разговор о продаже» — по записям ais', async () => {
        const { service, findByTranscriptionIds } = make({
            states: [
                stateOf('11', 1, 'done'),
                stateOf('12', 2, 'done'),
                stateOf('13', 3, 'queued'),
            ],
            records: [
                {
                    id: '1',
                    transcription_id: '11',
                    type: 'agent-analysis',
                    status: 'done',
                },
                {
                    id: '2',
                    transcription_id: '12',
                    type: 'call-classify',
                    status: 'done',
                    result: 'irrelevant',
                    user_result: { confidence: 0.95 },
                },
            ],
        });
        const result = await service.build(
            DOMAIN,
            [call(1, 100), call(2, 100), call(3, 100)] as never,
            NO_OUTCOMES,
        );
        // Записи ais читаются только по готовым расшифровкам.
        expect(findByTranscriptionIds).toHaveBeenCalledWith(['11', '12']);
        expect(result.total).toMatchObject({
            telephony: 3,
            transcribed: 2,
            analyzed: 1,
            notSalesTalk: 1,
            queued: 1,
        });
    });

    it('порог уверенности «не разговора» — из настроек портала', async () => {
        const { service, resolve } = make({
            states: [stateOf('12', 2, 'done')],
            records: [
                {
                    id: '2',
                    transcription_id: '12',
                    type: 'call-classify',
                    status: 'done',
                    result: 'irrelevant',
                    user_result: { confidence: 0.8 },
                },
            ],
            irrelevantConfidence: 0.9,
        });
        const result = await service.build(
            DOMAIN,
            [call(2, 100)] as never,
            NO_OUTCOMES,
        );
        expect(resolve).toHaveBeenCalledWith(DOMAIN);
        expect(result.total.notSalesTalk).toBe(0);
    });

    it('готовых расшифровок нет — записи ais и настройки портала не читаются', async () => {
        const { service, findByTranscriptionIds, resolve } = make({
            states: [stateOf('13', 3, 'error')],
        });
        const result = await service.build(
            DOMAIN,
            [call(3, 100)] as never,
            NO_OUTCOMES,
        );
        expect(findByTranscriptionIds).not.toHaveBeenCalled();
        expect(resolve).not.toHaveBeenCalled();
        expect(result.total.error).toBe(1);
    });

    it('записи ais читаются порциями по 500 расшифровок', async () => {
        const states = Array.from({ length: 1100 }, (_, i) =>
            stateOf(String(i + 1), i + 1, 'done'),
        );
        const { service, findByTranscriptionIds } = make({ states });
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        await service.build(
            DOMAIN,
            states.map((item, i) => call(i + 1, 100)) as never,
            NO_OUTCOMES,
        );
        expect(findByTranscriptionIds).toHaveBeenCalledTimes(3);
        expect(
            (findByTranscriptionIds.mock.calls as string[][][]).map(
                args => args[0].length,
            ),
        ).toEqual([500, 500, 100]);
    });

    it('звонки, которых у нас нет, попадают в список с причиной из решения скана', async () => {
        const { service } = make({});
        const outcomes: CallScanOutcomes = new Map([
            ['call_1', { kind: 'taken', ownerKind: 'company' }],
        ]);
        const result = await service.build(
            DOMAIN,
            [call(1, 700)] as never,
            outcomes,
        );
        expect(result.missingCalls).toHaveLength(1);
        expect(result.missingCalls[0]).toMatchObject({
            durationSec: 700,
            owner: 'company',
        });
    });
});
