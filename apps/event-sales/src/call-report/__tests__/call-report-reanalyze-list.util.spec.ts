import { reanalysisListRunKey } from '@lib/sales-ai-analytics';
import {
    hasCurrentVersions,
    listRunMarkOf,
    selectListCandidates,
    type ReanalysisListCurrentVersions,
    type ReanalysisListRow,
} from '../use-cases/call-report-reanalyze-list.util';
import type { ReanalysisRecordView } from '../use-cases/call-report-reanalyze.util';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';

/**
 * Отбор по списку транскрипций: все транскрипции списка своего портала с
 * готовой расшифровкой и активным разбором — независимо от серии промпта;
 * пропуски по причинам списка; повторы номеров — один раз; уже
 * переразобранные этим прогоном с теми же версиями — doneInRun, сменились
 * промпт, правила или методика — снова кандидат. Статус прогона —
 * call-report-reanalyze-list.status.spec.ts.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const IDS = ['101', '102', '103'];
const RUN_KEY = reanalysisListRunKey(IDS);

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

/** Сейчас: текущий промпт, правил и методики нет. */
const NOW_VERSIONS: ReanalysisListCurrentVersions = {
    prompt: CALL_REPORT_PROMPT_VERSION,
    rulesTagFor: () => null,
    methodology: null,
};

const select = (
    rows: (readonly [string, ReanalysisListRow])[],
    records: ReanalysisRecordView[],
    transcriptionIds: string[] = IDS,
    current: ReanalysisListCurrentVersions = NOW_VERSIONS,
) =>
    selectListCandidates({
        domain: DOMAIN,
        transcriptionIds,
        rows: new Map(rows),
        records,
        runKey: RUN_KEY,
        current,
    });

/** Запись, сделанная этим прогоном по списку, с версиями `versions`. */
const marked = (
    id: string,
    transcriptionId: string,
    versions: Record<string, string> = { prompt: CALL_REPORT_PROMPT_VERSION },
) =>
    record(id, transcriptionId, {
        user_result: {
            classifierCallType: 'presentation',
            reanalysisRun: RUN_KEY,
            versions,
        },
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

    it('активная запись сделана этим прогоном с теми же версиями — doneInRun; меткой другого прогона — снова кандидат', () => {
        const selection = select(
            [row('101'), row('102')],
            [
                record('1', '101', { status: 'superseded' }),
                marked('11', '101'),
                record('12', '102', {
                    user_result: {
                        reanalysisRun: 'list:000000000000',
                        versions: { prompt: CALL_REPORT_PROMPT_VERSION },
                    },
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

    it('сменились правила разбора портала, промпт или методика — звонок этого прогона переразбирается снова', () => {
        const rules = 'connection_lost@1';
        const withRules: ReanalysisListCurrentVersions = {
            ...NOW_VERSIONS,
            rulesTagFor: callType =>
                callType === 'presentation' ? rules : null,
        };
        const methodology = {
            tag: 'goal@2',
            appliesTo: (callType: string | null) => callType === 'presentation',
        };
        const records = [marked('11', '101')];
        // Те же версии — пропуск; правило включили — снова кандидат.
        expect(select([row('101')], records, ['101']).candidates).toEqual([]);
        expect(
            select([row('101')], records, ['101'], withRules).candidates,
        ).toHaveLength(1);
        // Запись уже с этим правилом — пропуск.
        const ruled = [
            marked('11', '101', {
                prompt: CALL_REPORT_PROMPT_VERSION,
                rules,
            }),
        ];
        expect(
            select([row('101')], ruled, ['101'], withRules).skippedBy.doneInRun,
        ).toBe(1);
        // Промпт сменился — кандидат.
        expect(
            select([row('101')], records, ['101'], {
                ...NOW_VERSIONS,
                prompt: 'focus-v9.9-2027-01-01',
            }).candidates,
        ).toHaveLength(1);
        // Методику выбрали — кандидат; запись с её меткой — пропуск.
        expect(
            hasCurrentVersions(records[0].user_result, {
                ...NOW_VERSIONS,
                methodology,
            }),
        ).toBe(false);
        expect(
            hasCurrentVersions(
                marked('11', '101', {
                    prompt: CALL_REPORT_PROMPT_VERSION,
                    methodology: 'goal@2',
                }).user_result,
                { ...NOW_VERSIONS, methodology },
            ),
        ).toBe(true);
    });
});
