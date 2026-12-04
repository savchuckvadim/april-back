import {
    isReanalysisListJob,
    isReanalysisListRun,
    normalizeTranscriptionId,
    REANALYSIS_LIST_RUN_KEY_PATTERN,
    REANALYSIS_LIST_STATUS_KEY_PATTERN,
    reanalysisListRunKey,
    reanalysisListStatusKey,
    uniqueTranscriptionIds,
} from '../reanalysis-list.types';
import {
    REANALYSIS_LIST_SKIP_REASONS,
    REANALYSIS_PERIOD_SKIP_REASONS,
    REANALYSIS_SKIP_REASON_LABELS,
    REANALYSIS_SKIP_REASONS,
    reanalysisScopeLabel,
    reanalysisStatusKey,
    reanalyzeJobId,
} from '../reanalysis.types';

/**
 * Контракт режима «по списку»: ключ прогона по множеству номеров, jobId и
 * ключ записи статуса списка; у периода — прежние jobId, ключ и подпись.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const PERIOD = { domain: DOMAIN, from: '2026-09-01', to: '2026-09-30' };

describe('reanalysisListRunKey', () => {
    it('ключ — list: и 12 знаков hex; порядок и повторы номеров не меняют ключ', () => {
        const key = reanalysisListRunKey(['71869', '71902', '70001']);
        expect(key).toMatch(REANALYSIS_LIST_RUN_KEY_PATTERN);
        expect(reanalysisListRunKey(['70001', '71902', '71869', '71869'])).toBe(
            key,
        );
        expect(reanalysisListRunKey(['71869', '71902'])).not.toBe(key);
    });

    it('номера без повторов — в порядке первого появления; ведущие нули отбрасываются', () => {
        expect(uniqueTranscriptionIds(['3', '1', '3', '2', '1'])).toEqual([
            '3',
            '1',
            '2',
        ]);
        expect(
            uniqueTranscriptionIds(['0071869', '71869', '0', 'abc']),
        ).toEqual(['71869', '0', 'abc']);
        expect(normalizeTranscriptionId('000')).toBe('0');
        expect(reanalysisListRunKey(['071869'])).toBe(
            reanalysisListRunKey(['71869']),
        );
    });

    it('ключ статуса: у боевого — ключ прогона, у dryRun — с :dry; оба проходят формат статуса', () => {
        const key = reanalysisListRunKey(['71869']);
        expect(reanalysisListStatusKey(key, false)).toBe(key);
        expect(reanalysisListStatusKey(key, undefined)).toBe(key);
        expect(reanalysisListStatusKey(key, true)).toBe(`${key}:dry`);
        expect(key).toMatch(REANALYSIS_LIST_STATUS_KEY_PATTERN);
        expect(`${key}:dry`).toMatch(REANALYSIS_LIST_STATUS_KEY_PATTERN);
        expect(`${key}:wet`).not.toMatch(REANALYSIS_LIST_STATUS_KEY_PATTERN);
        expect(isReanalysisListRun({ runKey: `${key}:dry` })).toBe(true);
    });
});

describe('jobId, ключ статуса и подпись прогона', () => {
    it('период — прежний jobId, ключ from..to и подпись дат', () => {
        expect(reanalyzeJobId({ ...PERIOD, part: 2 })).toBe(
            `call-report-reanalyze:${DOMAIN}:2026-09-01:2026-09-30:run:part-2`,
        );
        expect(isReanalysisListJob(PERIOD)).toBe(false);
        expect(reanalysisStatusKey(PERIOD)).toBe('2026-09-01..2026-09-30');
        expect(reanalysisScopeLabel(PERIOD)).toBe('2026-09-01..2026-09-30');
    });

    it('список — jobId и ключ статуса по ключу списка, подпись с числом звонков', () => {
        const list = { domain: DOMAIN, transcriptionIds: ['2', '1'] };
        const key = reanalysisListRunKey(['1', '2']);
        expect(isReanalysisListJob(list)).toBe(true);
        expect(reanalyzeJobId({ ...list, dryRun: true })).toBe(
            `call-report-reanalyze:${DOMAIN}:${key}:dry-run:part-1`,
        );
        expect(reanalysisStatusKey({ from: '', to: '', runKey: key })).toBe(
            key,
        );
        expect(reanalysisScopeLabel(list)).toBe(
            `по списку ${key} (звонков: 2)`,
        );
        expect(isReanalysisListRun({ runKey: key })).toBe(true);
        expect(isReanalysisListRun({})).toBe(false);
    });
});

describe('реестр причин пропуска', () => {
    it('причины периода и списка — из общего реестра, у каждой причины — подпись по-русски', () => {
        for (const reason of [
            ...REANALYSIS_PERIOD_SKIP_REASONS,
            ...REANALYSIS_LIST_SKIP_REASONS,
        ]) {
            expect(REANALYSIS_SKIP_REASONS).toContain(reason);
        }
        for (const reason of REANALYSIS_SKIP_REASONS) {
            expect(REANALYSIS_SKIP_REASON_LABELS[reason]).toMatch(/[а-я]/);
        }
        expect(REANALYSIS_PERIOD_SKIP_REASONS).toEqual([
            'upToDate',
            'noAnalysis',
            'notInRoster',
            'noActive',
        ]);
    });
});
