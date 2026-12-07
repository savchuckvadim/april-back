import { reanalysisListRunKey } from '@lib/sales-ai-analytics';
import {
    hasCurrentVersions,
    selectListCandidates,
    type ReanalysisListCurrentVersions,
} from '../use-cases/call-report-reanalyze-list.util';
import type { ReanalysisRecordView } from '../use-cases/call-report-reanalyze.util';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';

/**
 * Отбор по списку с типами, заданными вручную: тип отличается от типа
 * задания активной записи — кандидат даже при doneInRun; равен — прежнее
 * правило; версии (правила, методика) считаются для заданного типа;
 * кандидат несёт заданный тип, без типов кандидат прежний.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const IDS = ['5369'];
const RUN_KEY = reanalysisListRunKey(IDS);
const ROWS = new Map([
    ['5369', { id: '5369', domain: DOMAIN, ready: true, userId: '317' }],
]);

const NOW_VERSIONS: ReanalysisListCurrentVersions = {
    prompt: CALL_REPORT_PROMPT_VERSION,
    rulesTagFor: () => null,
    methodology: null,
};

/** Активная запись этого прогона с типом задания `decision`. */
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
        current: NOW_VERSIONS,
        ...(callTypes === undefined ? {} : { callTypes }),
    });

describe('selectListCandidates: тип звонка вручную', () => {
    it('тип задан и отличается от типа задания записи — кандидат, хотя запись сделана этим прогоном', () => {
        const selection = select(doneInRun(), { '5369': 'cold' });
        expect(selection.candidates).toHaveLength(1);
        expect(selection.candidates[0]).toMatchObject({
            transcriptionId: '5369',
            callType: 'cold',
        });
        expect(selection.skippedBy.doneInRun).toBe(0);
    });

    it('тип задан и равен типу задания записи (в том числе ручному) — пропуск doneInRun', () => {
        expect(
            select(doneInRun(), { '5369': 'decision' }).skippedBy.doneInRun,
        ).toBe(1);
        const manual = doneInRun({ manualCallType: 'cold' });
        expect(select(manual, { '5369': 'cold' }).skippedBy.doneInRun).toBe(1);
        // Ручной тип записи — действующий: задание «decision» его меняет.
        expect(
            select(manual, { '5369': 'decision' }).candidates[0]?.callType,
        ).toBe('decision');
    });

    it('без типов — прежнее правило, у кандидата поля типа нет', () => {
        expect(select(doneInRun()).skippedBy.doneInRun).toBe(1);
        const other = select(doneInRun({ reanalysisRun: 'list:000000000000' }));
        expect(other.candidates).toHaveLength(1);
        expect(other.candidates[0]).not.toHaveProperty('callType');
    });

    it('тип для номера не из нагрузки или код не из набора — не действует', () => {
        const broken = { '5369': 'irrelevant' } as unknown as Record<
            string,
            'cold'
        >;
        expect(select(doneInRun(), broken).skippedBy.doneInRun).toBe(1);
        expect(
            select(doneInRun(), { '9999': 'cold' }).skippedBy.doneInRun,
        ).toBe(1);
    });
});

describe('hasCurrentVersions: версии для заданного типа', () => {
    const methodology = {
        tag: 'goal@2',
        appliesTo: (callType: string | null) => callType === 'cold',
    };
    const current = { ...NOW_VERSIONS, methodology };

    it('методика применима к заданному типу и не применима к прежнему — запись без её метки не актуальна', () => {
        const record = doneInRun().user_result;
        expect(hasCurrentVersions(record, current)).toBe(true);
        expect(hasCurrentVersions(record, current, 'cold')).toBe(false);
    });

    it('методика применима к прежнему типу и не применима к заданному — запись с её меткой не актуальна', () => {
        const record = doneInRun({
            classifierCallType: 'cold',
            versions: {
                prompt: CALL_REPORT_PROMPT_VERSION,
                methodology: 'goal@2',
            },
        }).user_result;
        expect(hasCurrentVersions(record, current)).toBe(true);
        expect(hasCurrentVersions(record, current, 'decision')).toBe(false);
    });

    it('правила разбора — по заданному типу', () => {
        const withRules: ReanalysisListCurrentVersions = {
            ...NOW_VERSIONS,
            rulesTagFor: callType => (callType === 'cold' ? 'rule@1' : null),
        };
        const record = doneInRun().user_result;
        expect(hasCurrentVersions(record, withRules)).toBe(true);
        expect(hasCurrentVersions(record, withRules, 'cold')).toBe(false);
    });
});
