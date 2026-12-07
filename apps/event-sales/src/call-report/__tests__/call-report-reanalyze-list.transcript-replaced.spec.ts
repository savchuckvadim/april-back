import {
    REANALYSIS_TRANSCRIPT_REPLACED_FIELD,
    reanalysisListRunKey,
} from '@lib/sales-ai-analytics';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import { buildConversationReplacementRecord } from '../conversation/conversation-replacement.record';
import { conversationRows } from '../conversation/__tests__/conversation-analysis.fixture';
import {
    selectListCandidates,
    type ReanalysisListCurrentVersions,
} from '../use-cases/call-report-reanalyze-list.util';
import { buildReanalysisRecord } from '../use-cases/call-report-reanalyze.record';
import type { ReanalysisRecordView } from '../use-cases/call-report-reanalyze.util';

/**
 * Метка «расшифровка заменена»: запись с меткой — кандидат переразбора по
 * списку даже при doneInRun (в том числе с типом, заданным вручную); без
 * метки — прежнее правило; новая запись разбора метку не несёт.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const IDS = ['5369'];
const RUN_KEY = reanalysisListRunKey(IDS);
const ROWS = new Map([
    ['5369', { id: '5369', domain: DOMAIN, ready: true, userId: '317' }],
]);
const CURRENT: ReanalysisListCurrentVersions = {
    prompt: CALL_REPORT_PROMPT_VERSION,
    rulesTagFor: () => null,
    methodology: null,
};
const MARK = { [REANALYSIS_TRANSCRIPT_REPLACED_FIELD]: '2026-12-07T09:30:00Z' };

/** Активная запись, уже переразобранная этим прогоном с текущими версиями. */
const doneInRun = (
    over: Record<string, unknown> = {},
): ReanalysisRecordView => ({
    id: '11',
    type: 'agent-analysis',
    status: 'done',
    transcription_id: '5369',
    user_result: {
        classifierCallType: 'decision',
        callType: 'decision',
        reanalysisRun: RUN_KEY,
        versions: { prompt: CALL_REPORT_PROMPT_VERSION },
        ...over,
    },
});

const select = (
    record: ReanalysisRecordView,
    callTypes?: Record<string, 'cold' | 'decision'>,
) =>
    selectListCandidates({
        domain: DOMAIN,
        transcriptionIds: IDS,
        rows: ROWS,
        records: [record],
        runKey: RUN_KEY,
        current: CURRENT,
        ...(callTypes === undefined ? {} : { callTypes }),
    });

describe('selectListCandidates: метка «расшифровка заменена»', () => {
    it('запись с меткой — кандидат, хотя переразобрана этим прогоном с теми же версиями', () => {
        const selection = select(doneInRun(MARK));
        expect(selection.candidates).toHaveLength(1);
        expect(selection.candidates[0]).toMatchObject({
            transcriptionId: '5369',
        });
        expect(selection.skippedBy.doneInRun).toBe(0);
    });

    it('без метки — прежнее правило: пропуск doneInRun', () => {
        const selection = select(doneInRun());
        expect(selection.candidates).toHaveLength(0);
        expect(selection.skippedBy.doneInRun).toBe(1);
    });

    it('с заданным вручную типом, равным типу записи, — всё равно кандидат и несёт тип', () => {
        const selection = select(doneInRun(MARK), { '5369': 'decision' });
        expect(selection.candidates[0]).toMatchObject({
            transcriptionId: '5369',
            callType: 'decision',
        });
        expect(
            select(doneInRun(MARK), { '5369': 'cold' }).candidates[0]?.callType,
        ).toBe('cold');
    });

    it('замещённая запись с меткой не действует — активной нет', () => {
        expect(
            select({ ...doneInRun(MARK), status: 'superseded' }).skippedBy
                .noActive,
        ).toBe(1);
    });
});

describe('новая запись разбора метку не переносит', () => {
    const ROW = {
        ...conversationRows(1)[0],
        id: '5369',
    };
    const DTO = {
        callType: 'decision',
        summary: 'итог',
    } as AgentCallAnalysisDto;

    it('buildReanalysisRecord: метки нет, ручной тип перенесён', () => {
        const record = buildReanalysisRecord({
            row: ROW,
            old: { id: '11', user_result: { manualCallType: 'cold', ...MARK } },
            dto: DTO,
            versions: {
                prompt: CALL_REPORT_PROMPT_VERSION,
                rubric: 'sections-7-v1',
                registry: 'abc',
                attribution: '2026-08-24',
                classifier: '2026-09-05',
            },
            usage: {},
            model: null,
            runKey: RUN_KEY,
        });
        const result = record.user_result as Record<string, unknown>;
        expect(result).not.toHaveProperty(REANALYSIS_TRANSCRIPT_REPLACED_FIELD);
        expect(result.manualCallType).toBe('cold');
        // Повтор того же списка после переразбора снова пропускает звонок.
        expect(
            select({ ...doneInRun(), user_result: result }).skippedBy.doneInRun,
        ).toBe(1);
    });

    it('buildConversationReplacementRecord: метки нет', () => {
        const record = buildConversationReplacementRecord({
            row: conversationRows(2)[1],
            old: { id: '70', user_result: { ...MARK } } as never,
            agentName: 'call-report-analyzer',
            dto: DTO,
            classifierCallType: null,
            usage: {},
        });
        expect(record.user_result).not.toHaveProperty(
            REANALYSIS_TRANSCRIPT_REPLACED_FIELD,
        );
    });
});
