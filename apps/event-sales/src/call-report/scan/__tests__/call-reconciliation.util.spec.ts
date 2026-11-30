import type { TranscriptionPipelineStateView } from '@lib/call-lib';
import type { AiEntityDto } from '@lib/call-lib';
import {
    buildReconciliation,
    MISSING_REASONS,
    missingReasonOf,
    ownerOfOutcome,
    verdictOf,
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

const state = (
    id: string,
    activityId: number,
    status: string,
): TranscriptionPipelineStateView => ({
    id,
    activityId: String(activityId),
    status,
    callStartedAt: null,
    durationSec: null,
    userId: null,
    updatedAt: null,
});

const record = (
    id: string,
    type: string,
    overrides: Partial<AiEntityDto> = {},
): AiEntityDto =>
    ({
        id,
        type,
        status: 'done',
        result: '',
        user_result: null,
        ...overrides,
    }) as unknown as AiEntityDto;

describe('verdictOf', () => {
    it('действующий глубокий разбор — «разобрано»', () => {
        expect(verdictOf([record('1', 'agent-analysis')], 0.7)).toEqual({
            analyzed: true,
            notSalesTalk: false,
        });
    });

    it('замещённый разбор не считается', () => {
        expect(
            verdictOf(
                [record('1', 'agent-analysis', { status: 'superseded' })],
                0.7,
            ).analyzed,
        ).toBe(false);
    });

    it('уверенная классификация «нерелевантный» — «не разговор о продаже»', () => {
        const verdict = verdictOf(
            [
                record('1', 'call-classify', {
                    result: 'irrelevant',
                    user_result: { confidence: 0.9 } as never,
                }),
            ],
            0.7,
        );
        expect(verdict).toEqual({ analyzed: false, notSalesTalk: true });
    });

    it('неуверенная классификация (ниже порога портала) — не считается: разбор по такому звонку идёт', () => {
        expect(
            verdictOf(
                [
                    record('1', 'call-classify', {
                        result: 'irrelevant',
                        user_result: { confidence: 0.5 } as never,
                    }),
                ],
                0.7,
            ).notSalesTalk,
        ).toBe(false);
    });

    it('действует самая новая классификация, замещённая и другие типы — нет', () => {
        const records = [
            record('5', 'call-classify', {
                result: 'irrelevant',
                status: 'superseded',
                user_result: { confidence: 1 } as never,
            }),
            record('3', 'call-classify', {
                result: 'irrelevant',
                user_result: { confidence: 0.9 } as never,
            }),
            record('4', 'call-classify', {
                result: 'cold',
                user_result: { confidence: 0.9 } as never,
            }),
        ];
        // Самая новая действующая — id 4 («cold»), прежняя «нерелевантный» не в счёт.
        expect(verdictOf(records, 0.7).notSalesTalk).toBe(false);
    });

    it('нет записи о числе уверенности — тип признаётся безусловно', () => {
        expect(
            verdictOf(
                [record('1', 'call-classify', { result: 'irrelevant' })],
                0.7,
            ).notSalesTalk,
        ).toBe(true);
    });
});

describe('missingReasonOf / ownerOfOutcome', () => {
    it('звонок без дела: причина и «нет дела»', () => {
        expect(missingReasonOf({ CRM_ACTIVITY_ID: undefined }, undefined)).toBe(
            MISSING_REASONS.noActivity,
        );
        expect(ownerOfOutcome({ CRM_ACTIVITY_ID: undefined }, undefined)).toBe(
            'none',
        );
    });

    it.each([
        [{ kind: 'tooFresh' } as const, MISSING_REASONS.tooFresh, 'unknown'],
        [
            { kind: 'activityMissing' } as const,
            MISSING_REASONS.activityMissing,
            'unknown',
        ],
        [
            { kind: 'skipped', reason: 'noAudio', ownerKind: 'deal' } as const,
            MISSING_REASONS.noAudio,
            'deal',
        ],
        [
            {
                kind: 'skipped',
                reason: 'nonDeal',
                ownerKind: 'contact',
            } as const,
            MISSING_REASONS.nonDeal,
            'contact',
        ],
        [
            { kind: 'taken', ownerKind: 'company' } as const,
            MISSING_REASONS.taken,
            'company',
        ],
        [undefined, MISSING_REASONS.unknown, 'unknown'],
    ])(
        'решение скана → причина и вид владельца дела',
        (outcome, reason, owner) => {
            expect(missingReasonOf({ CRM_ACTIVITY_ID: 5 }, outcome)).toBe(
                reason,
            );
            expect(ownerOfOutcome({ CRM_ACTIVITY_ID: 5 }, outcome)).toBe(owner);
        },
    );

    it('причины — словами, без кодов и латиницы', () => {
        for (const text of Object.values(MISSING_REASONS)) {
            expect(text).not.toMatch(/[A-Za-z]/);
        }
    });
});

describe('buildReconciliation', () => {
    const NO_OUTCOMES: CallScanOutcomes = new Map();

    it('считает состояния строк и раскладывает по длительности', () => {
        const rows = [
            call(1, 60), // распознан, разобран
            call(2, 200), // распознан, не разговор о продаже
            call(3, 700), // в очереди
            call(4, 1600), // в работе
            call(5, 1700), // ошибка
            call(6, 90), // у нас нет
        ];
        const states = new Map([
            ['1', state('11', 1, 'done')],
            ['2', state('12', 2, 'done')],
            ['3', state('13', 3, 'queued')],
            ['4', state('14', 4, 'processing')],
            ['5', state('15', 5, 'error')],
        ]);
        const verdicts = new Map<string, CallVerdict>([
            ['11', { analyzed: true, notSalesTalk: false }],
            ['12', { analyzed: false, notSalesTalk: true }],
        ]);
        const result = buildReconciliation({
            rows,
            states,
            verdicts,
            outcomes: NO_OUTCOMES,
        });
        expect(result.total).toEqual({
            telephony: 6,
            transcribed: 2,
            analyzed: 1,
            notSalesTalk: 1,
            queued: 1,
            processing: 1,
            error: 1,
            missing: 1,
        });
        expect(result.byDuration.upTo3Min).toMatchObject({
            telephony: 2,
            transcribed: 1,
            analyzed: 1,
            missing: 1,
        });
        expect(result.byDuration.from3to10Min).toMatchObject({
            telephony: 1,
            transcribed: 1,
            notSalesTalk: 1,
        });
        expect(result.byDuration.from10to25Min).toMatchObject({
            telephony: 1,
            queued: 1,
        });
        expect(result.byDuration.from25Min).toMatchObject({
            telephony: 2,
            processing: 1,
            error: 1,
        });
        expect(result.missingTotal).toBe(1);
    });
});
