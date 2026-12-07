import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { buildConversationReplacementRecord } from '../conversation/conversation-replacement.record';
import { conversationRows } from '../conversation/__tests__/conversation-analysis.fixture';
import { buildReanalysisRecord } from '../use-cases/call-report-reanalyze.record';

/**
 * Ручной тип звонка в записи разбора: задан в прогоне — пишется в
 * `manualCallType`; не задан — переносится из старой записи (и при замене
 * разбора разговором); `classifierCallType` остаётся словом классификатора,
 * `classifierMismatch` считается как раньше.
 */
const ROW = {
    id: 't-1',
    dedupKey: null,
    domain: 'gsr.bitrix24.ru',
    activityId: 'a-row',
    callId: null,
    callStartedAt: new Date('2026-09-10T10:00:00Z'),
    provider: 'yandex',
    status: 'done',
    text: 'текст',
    segments: null,
    durationSec: '600',
    entityType: 'deal',
    entityId: '5',
    userId: '317',
    createdAt: null,
    updatedAt: null,
};

const VERSIONS = {
    prompt: CALL_REPORT_PROMPT_VERSION,
    rubric: 'sections-7-v1',
    registry: 'abc',
    attribution: '2026-08-24',
    classifier: '2026-09-05',
};

const DTO = {
    callType: 'cold',
    summary: 'итог',
    needsFound: false,
    presentationDone: false,
};

const build = (
    oldResult: Record<string, unknown>,
    manualCallType?: 'cold' | 'decision' | null,
) =>
    buildReanalysisRecord({
        row: ROW,
        old: { id: '41', user_result: oldResult },
        dto: DTO,
        versions: VERSIONS,
        usage: {},
        model: null,
        runKey: 'list:3f9a1c0b7d2e',
        ...(manualCallType === undefined ? {} : { manualCallType }),
    }).user_result as Record<string, unknown>;

describe('buildReanalysisRecord: manualCallType', () => {
    it('тип задан в прогоне — записан; classifierCallType прежний, расхождение честно true', () => {
        const result = build({ classifierCallType: 'decision' }, 'cold');
        expect(result).toMatchObject({
            manualCallType: 'cold',
            classifierCallType: 'decision',
            classifierMismatch: true,
            callType: 'cold',
        });
    });

    it('тип не задан — ручной тип старой записи переносится как есть', () => {
        for (const manualCallType of [undefined, null] as const) {
            const result = build(
                { classifierCallType: 'decision', manualCallType: 'cold' },
                manualCallType,
            );
            expect(result.manualCallType).toBe('cold');
            expect(result.classifierCallType).toBe('decision');
        }
    });

    it('заданный тип важнее ручного типа старой записи', () => {
        expect(
            build({ manualCallType: 'cold' }, 'decision').manualCallType,
        ).toBe('decision');
    });

    it('ручного типа нет нигде (или он не из набора) — поля нет', () => {
        expect(build({ classifierCallType: 'cold' })).not.toHaveProperty(
            'manualCallType',
        );
        expect(build({ manualCallType: 'irrelevant' })).not.toHaveProperty(
            'manualCallType',
        );
    });
});

describe('buildConversationReplacementRecord: manualCallType', () => {
    const row = conversationRows(2)[1];
    const dto = { callType: 'cold', summary: 'итог' } as AgentCallAnalysisDto;
    const replace = (userResult: Record<string, unknown>) =>
        buildConversationReplacementRecord({
            row,
            old: { id: '70', user_result: userResult } as never,
            agentName: 'call-report-analyzer',
            dto,
            classifierCallType: 'presentation',
            usage: {},
        }).user_result as Record<string, unknown>;

    it('ручной тип прежнего разбора переносится в запись замены; classifierCallType — из классификации', () => {
        expect(replace({ manualCallType: 'decision' })).toMatchObject({
            manualCallType: 'decision',
            classifierCallType: 'presentation',
            reanalysisOf: '70',
        });
        expect(replace({})).not.toHaveProperty('manualCallType');
    });
});
