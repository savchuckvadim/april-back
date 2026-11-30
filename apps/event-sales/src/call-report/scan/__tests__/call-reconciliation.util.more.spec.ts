import { CALL_MISSING_LIST_LIMIT } from '@lib/call-lib/call-report/call-catch-up';
import {
    buildReconciliation,
    MISSING_REASONS,
    type CallVerdict,
} from '../call-reconciliation.util';
import type { CallScanOutcomes } from '../call-scan-outcome';

const call = (
    activityId: number | undefined,
    durationSec: number,
    overrides: Record<string, unknown> = {},
) => ({
    CALL_ID: `call_${activityId ?? 'x'}_${durationSec}`,
    CRM_ACTIVITY_ID: activityId,
    PORTAL_USER_ID: 323,
    CALL_DURATION: durationSec,
    CALL_START_DATE: '2026-11-25T11:47:00+03:00',
    ...overrides,
});

describe('buildReconciliation', () => {
    const NO_OUTCOMES: CallScanOutcomes = new Map();
    const NO_VERDICTS = new Map<string, CallVerdict>();

    it('список «которых у нас нет»: дата, длительность, сотрудник, к чему привязано дело, причина', () => {
        const outcomes: CallScanOutcomes = new Map([
            [
                'call_6_90',
                { kind: 'skipped', reason: 'nonDeal', ownerKind: 'contact' },
            ],
        ]);
        const result = buildReconciliation({
            rows: [call(6, 90), call(undefined, 40)],
            states: new Map(),
            verdicts: NO_VERDICTS,
            outcomes,
        });
        expect(result.missingCalls).toEqual([
            {
                startedAt: '2026-11-25T11:47:00+03:00',
                durationSec: 90,
                userId: 323,
                owner: 'contact',
                reason: MISSING_REASONS.nonDeal,
            },
            {
                startedAt: '2026-11-25T11:47:00+03:00',
                durationSec: 40,
                userId: 323,
                owner: 'none',
                reason: MISSING_REASONS.noActivity,
            },
        ]);
    });

    it('список не длиннее лимита, а счётчик «нет у нас» считает все', () => {
        const rows = Array.from(
            { length: CALL_MISSING_LIST_LIMIT + 25 },
            (_, i) => call(1000 + i, 100),
        );
        const result = buildReconciliation({
            rows,
            states: new Map(),
            verdicts: NO_VERDICTS,
            outcomes: NO_OUTCOMES,
        });
        expect(result.missingCalls).toHaveLength(CALL_MISSING_LIST_LIMIT);
        expect(result.missingTotal).toBe(CALL_MISSING_LIST_LIMIT + 25);
        expect(result.total.missing).toBe(CALL_MISSING_LIST_LIMIT + 25);
    });

    it('сотрудник без числа и дата без значения — null', () => {
        const result = buildReconciliation({
            rows: [
                call(9, 100, {
                    PORTAL_USER_ID: undefined,
                    CALL_START_DATE: undefined,
                }),
            ],
            states: new Map(),
            verdicts: NO_VERDICTS,
            outcomes: NO_OUTCOMES,
        });
        expect(result.missingCalls[0]).toMatchObject({
            userId: null,
            startedAt: null,
        });
    });

    it('пустая выборка — нули и пустой список', () => {
        const result = buildReconciliation({
            rows: [],
            states: new Map(),
            verdicts: NO_VERDICTS,
            outcomes: NO_OUTCOMES,
        });
        expect(result.total.telephony).toBe(0);
        expect(result.missingCalls).toEqual([]);
    });
});
