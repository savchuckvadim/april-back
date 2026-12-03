import {
    REANALYSIS_LIST_SKIP_REASONS,
    reanalysisListRunKey,
    type ReanalysisRunStatus,
} from '@lib/sales-ai-analytics';
import {
    initialListRunStatus,
    listRunMarkOf,
    selectListCandidates,
    type ReanalysisListRow,
} from '../use-cases/call-report-reanalyze-list.util';
import type {
    ReanalysisRecordView,
    ReanalysisSelection,
} from '../use-cases/call-report-reanalyze.util';
import {
    buildAnalysisVersions,
    CALL_REPORT_PROMPT_VERSION,
    CALL_REPORT_REGISTRY_BUILTIN,
} from '../contracts/call-report-versions.const';

/**
 * Отбор по списку транскрипций: все транскрипции списка своего портала с
 * готовой расшифровкой и активным разбором — независимо от серии промпта;
 * пропуски по причинам списка; повторы номеров — один раз; уже
 * переразобранные этим прогоном — doneInRun. Статус прогона по списку:
 * ключ, номера, пустой период и счётчики повтора запуска.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-03T18:00:00Z');
const IDS = ['101', '102', '103'];
const RUN_KEY = reanalysisListRunKey(IDS);
const VERSIONS = buildAnalysisVersions(CALL_REPORT_REGISTRY_BUILTIN);

const row = (
    id: string,
    over: Partial<ReanalysisListRow> = {},
): readonly [string, ReanalysisListRow] => [
    id,
    {
        id,
        domain: DOMAIN,
        ready: true,
        userId: '317',
        ...over,
    },
];

const record = (
    id: string,
    transcriptionId: string,
    over: Partial<ReanalysisRecordView> = {},
): ReanalysisRecordView => ({
    id,
    type: 'agent-analysis',
    status: 'done',
    transcription_id: transcriptionId,
    user_result: { versions: { prompt: CALL_REPORT_PROMPT_VERSION } },
    ...over,
});

const select = (
    rows: (readonly [string, ReanalysisListRow])[],
    records: ReanalysisRecordView[],
    transcriptionIds: string[] = IDS,
) =>
    selectListCandidates({
        domain: DOMAIN,
        transcriptionIds,
        rows: new Map(rows),
        records,
        runKey: RUN_KEY,
    });

describe('selectListCandidates', () => {
    it('берёт все транскрипции списка с активным разбором — и разборы текущей версии промпта', () => {
        const selection = select(
            [row('101'), row('102'), row('103')],
            [
                record('1', '101'),
                record('2', '102', {
                    user_result: {
                        versions: { prompt: 'focus-v2.2-2026-09-08' },
                    },
                }),
                record('3', '103', { user_result: {} }),
            ],
        );
        expect(selection.candidates.map(item => item.transcriptionId)).toEqual(
            IDS,
        );
        expect(selection.candidates[0]).toMatchObject({
            userId: '317',
            old: { id: '1' },
            oldPromptVersion: CALL_REPORT_PROMPT_VERSION,
        });
        expect(selection.candidates[2].oldPromptVersion).toBeNull();
        expect(selection.methodologyOnly).toBe(0);
        expect(Object.values(selection.skippedBy).every(n => n === 0)).toBe(
            true,
        );
    });

    it('чужой портал, нет строки или расшифровка не готова — пропуск с причиной; домен без учёта регистра', () => {
        const selection = select(
            [
                row('101', { domain: 'other.bitrix24.ru' }),
                row('103', { ready: false }),
                row('104', { domain: null }),
                row('105', { domain: DOMAIN.toUpperCase() }),
            ],
            [record('1', '101'), record('3', '103'), record('5', '105')],
            ['101', '102', '103', '104', '105'],
        );
        expect(selection.candidates.map(item => item.transcriptionId)).toEqual([
            '105',
        ]);
        expect(selection.skippedBy).toEqual({
            foreignDomain: 2,
            noTranscription: 2,
            noAnalysis: 0,
            noActive: 0,
            doneInRun: 0,
        });
    });

    it('без разбора — noAnalysis, все записи замещены — noActive', () => {
        const selection = select(
            [row('101'), row('102')],
            [record('2', '102', { status: 'superseded' })],
            ['101', '102'],
        );
        expect(selection.candidates).toEqual([]);
        expect(selection.skippedBy).toMatchObject({
            noAnalysis: 1,
            noActive: 1,
        });
    });

    it('повтор номера в списке — один кандидат', () => {
        const selection = select(
            [row('101')],
            [record('1', '101')],
            ['101', '101', '101'],
        );
        expect(selection.candidates).toHaveLength(1);
        expect(Object.values(selection.skippedBy).every(n => n === 0)).toBe(
            true,
        );
    });

    it('активная запись сделана этим прогоном — doneInRun; меткой другого прогона — снова кандидат', () => {
        const selection = select(
            [row('101'), row('102')],
            [
                record('1', '101', { status: 'superseded' }),
                record('11', '101', {
                    user_result: { reanalysisRun: RUN_KEY },
                }),
                record('12', '102', {
                    user_result: { reanalysisRun: 'list:000000000000' },
                }),
            ],
            ['101', '102'],
        );
        expect(selection.candidates.map(item => item.old.id)).toEqual(['12']);
        expect(selection.skippedBy.doneInRun).toBe(1);
        expect(listRunMarkOf({ reanalysisRun: RUN_KEY })).toBe(RUN_KEY);
        expect(listRunMarkOf({})).toBeNull();
        expect(listRunMarkOf(null)).toBeNull();
    });
});

const listSelection = (
    candidates: number,
    doneInRun = 0,
): ReanalysisSelection => ({
    candidates: Array.from({ length: candidates }, (_, index) => ({
        transcriptionId: String(index),
        userId: null,
        old: { id: String(index), user_result: {} },
        oldPromptVersion: null,
        oldSeries: null,
    })),
    skippedBy: {
        foreignDomain: 0,
        noTranscription: 0,
        noAnalysis: 0,
        noActive: 0,
        doneInRun,
    },
    methodologyOnly: 0,
});

const previous = (over: Partial<ReanalysisRunStatus>): ReanalysisRunStatus => ({
    ...initialListRunStatus({
        data: { domain: DOMAIN, transcriptionIds: IDS },
        runKey: RUN_KEY,
        versions: VERSIONS,
        selection: listSelection(3),
        previous: null,
        now: NOW,
    }),
    ...over,
});

describe('initialListRunStatus', () => {
    it('новый прогон: ключ и номера списка, пустой период, все сотрудники, причины списка', () => {
        const status = initialListRunStatus({
            data: { domain: DOMAIN, transcriptionIds: [...IDS, '101'] },
            runKey: RUN_KEY,
            versions: VERSIONS,
            selection: listSelection(3),
            previous: null,
            now: NOW,
        });
        expect(status).toMatchObject({
            domain: DOMAIN,
            from: '',
            to: '',
            userIds: null,
            runKey: RUN_KEY,
            transcriptionIds: IDS,
            part: 1,
            candidates: 3,
            done: 0,
            total: 3,
            dryRun: false,
            finished: false,
            startedAt: NOW.toISOString(),
        });
        expect(Object.keys(status.skippedBy).sort()).toEqual(
            [...REANALYSIS_LIST_SKIP_REASONS].sort(),
        );
    });

    it('повтор запуска после окончания продолжает счётчики прогона: сделанное не теряется', () => {
        const done = previous({
            finished: true,
            done: 3,
            tokens: 3600,
            price: 5.4,
            part: 1,
            promptVersion: 'focus-v3.3-2026-11-01',
            startedAt: '2026-12-03T17:00:00.000Z',
        });
        const status = initialListRunStatus({
            data: { domain: DOMAIN, transcriptionIds: IDS },
            runKey: RUN_KEY,
            versions: VERSIONS,
            selection: listSelection(0, 3),
            previous: done,
            now: NOW,
        });
        expect(status).toMatchObject({
            part: 2,
            candidates: 0,
            done: 3,
            total: 3,
            tokens: 3600,
            price: 5.4,
            skipped: 3,
            startedAt: '2026-12-03T17:00:00.000Z',
            promptVersion: CALL_REPORT_PROMPT_VERSION,
            finished: false,
        });
    });

    it('dryRun считает с нуля и не продолжает; поверх dryRun боевой прогон тоже с нуля', () => {
        const done = previous({ finished: true, done: 3, tokens: 3600 });
        const dry = initialListRunStatus({
            data: { domain: DOMAIN, transcriptionIds: IDS, dryRun: true },
            runKey: RUN_KEY,
            versions: VERSIONS,
            selection: listSelection(3),
            previous: done,
            now: NOW,
        });
        expect(dry).toMatchObject({
            dryRun: true,
            done: 0,
            tokens: 0,
            part: 1,
        });

        const afterDry = initialListRunStatus({
            data: { domain: DOMAIN, transcriptionIds: IDS },
            runKey: RUN_KEY,
            versions: VERSIONS,
            selection: listSelection(3),
            previous: { ...dry, finished: true },
            now: NOW,
        });
        expect(afterDry).toMatchObject({ dryRun: false, done: 0, part: 1 });
    });
});
