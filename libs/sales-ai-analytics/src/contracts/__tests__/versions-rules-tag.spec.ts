import {
    analysisRulesTagOf,
    PORTAL_ANALYSIS_RULE_CODES,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    AI_ANALYSIS_SERIES_START,
    comparableFrom,
    comparableFromVersions,
    versionDate,
    versionFieldSeriesDate,
    versionSeriesDate,
    versionsSeriesKey,
    type AnalysisVersions,
} from '../versions.types';

/**
 * Метка правил разбора портала `versions.rules` (02.12.2026) отмечает
 * разборы с правилами, но ряд оценок не рвёт: в ней нет даты, и граница
 * сравнимости и серия набора версий остаются прежними.
 */

/** Набор версий 3.5 — как пишет его event-sales с 26.11.2026. */
const V35: AnalysisVersions = {
    prompt: 'focus-v3.5-2026-11-26',
    rubric: 'sections-7-v2',
    registry: 'a1b2c3d4e5f6',
    attribution: '2026-08-24',
    classifier: '2026-10-21',
};

/** Метка всех правил перечня сразу — самая длинная из возможных (версия 12). */
const ALL_RULES_TAG = analysisRulesTagOf(PORTAL_ANALYSIS_RULE_CODES, () => 12);

describe('versions.rules — метка правил разбора портала', () => {
    it('в метке правил нет даты: ни таблица серий, ни строка не дают границы', () => {
        for (const tag of ['cold-demo@1', 'cold-demo@1,pres-visual@2']) {
            expect(versionDate(tag)).toBeNull();
            expect(versionSeriesDate(tag)).toBeNull();
            expect(versionFieldSeriesDate('rules', tag)).toBeNull();
        }
        expect(ALL_RULES_TAG).not.toBeNull();
        expect(versionDate(ALL_RULES_TAG ?? '')).toBeNull();
    });

    it('граница сравнимости и серия набора с меткой правил — как без неё', () => {
        const withRules: AnalysisVersions = {
            ...V35,
            rules: ALL_RULES_TAG ?? '',
        };

        expect(comparableFromVersions(V35)).toBe(AI_ANALYSIS_SERIES_START);
        expect(comparableFromVersions(withRules)).toBe(
            comparableFromVersions(V35),
        );
        expect(versionsSeriesKey(withRules)).toBe(versionsSeriesKey(V35));
        expect(comparableFrom([withRules.rules ?? ''])).toBe('');
    });

    it('с методикой и правилами вместе граница тоже прежняя', () => {
        expect(
            comparableFromVersions({
                ...V35,
                methodology: 'polyansky@1.0.0',
                rules: 'cold-demo@1',
            }),
        ).toBe(AI_ANALYSIS_SERIES_START);
    });
});
