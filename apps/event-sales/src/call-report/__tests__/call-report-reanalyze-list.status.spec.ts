import {
    REANALYSIS_LIST_SKIP_REASONS,
    reanalysisListRunKey,
    type ReanalysisRunStatus,
} from '@lib/sales-ai-analytics';
import { initialListRunStatus } from '../use-cases/call-report-reanalyze-list.util';
import type { ReanalysisSelection } from '../use-cases/call-report-reanalyze.util';
import {
    buildAnalysisVersions,
    CALL_REPORT_PROMPT_VERSION,
    CALL_REPORT_REGISTRY_BUILTIN,
} from '../contracts/call-report-versions.const';

/**
 * Статус прогона по списку: ключ и номера списка, пустой период, все
 * сотрудники, причины списка; повтор запуска продолжает счётчики прогона,
 * dryRun считает с нуля и ничего не продолжает.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const NOW = new Date('2026-12-03T18:00:00Z');
const IDS = ['101', '102', '103'];
const RUN_KEY = reanalysisListRunKey(IDS);
const VERSIONS = buildAnalysisVersions(CALL_REPORT_REGISTRY_BUILTIN);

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
    it('новый прогон: ключ и номера списка (без ведущих нулей и повторов), пустой период, все сотрудники, причины списка', () => {
        const status = initialListRunStatus({
            data: { domain: DOMAIN, transcriptionIds: [...IDS, '0101'] },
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
            runKey: `${RUN_KEY}:dry`,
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
            runKey: `${RUN_KEY}:dry`,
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
