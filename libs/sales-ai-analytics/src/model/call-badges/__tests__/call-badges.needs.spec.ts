import {
    CALL_BADGE_NEEDS_SECTION,
    isNeedsUnjudgeable,
    needsMissingState,
    needsRelevanceOf,
    needsUnjudgeableReason,
} from '../call-badges.needs';

/**
 * «Потребности не выявлены» — одно правило для бейджа списка и строки
 * страницы звонка: судить не по чему при исходе «связь прервалась» и при
 * неактуальном разделе потребностей.
 */
describe('needsMissingState', () => {
    const base = {
        needsFound: false,
        needsRelevance: 100,
        outcome: 'postponed',
    };

    it('не выявлены, раздел актуален, исход обычный — «да»; выявлены — «нет»', () => {
        expect(needsMissingState(base)).toBe('yes');
        expect(needsMissingState({ ...base, needsFound: true })).toBe('no');
    });

    it('исход «связь прервалась» — «неизвестно»', () => {
        expect(needsMissingState({ ...base, outcome: 'connection_lost' })).toBe(
            'unknown',
        );
    });

    it('раздел неактуален (0 и ниже) — «неизвестно»; раздела нет — судим по признаку', () => {
        expect(needsMissingState({ ...base, needsRelevance: 0 })).toBe(
            'unknown',
        );
        expect(needsMissingState({ ...base, needsRelevance: -1 })).toBe(
            'unknown',
        );
        expect(needsMissingState({ ...base, needsRelevance: null })).toBe(
            'yes',
        );
    });

    it('признака нет — «неизвестно»', () => {
        for (const needsFound of [null, undefined]) {
            expect(needsMissingState({ ...base, needsFound })).toBe('unknown');
        }
    });
});

describe('isNeedsUnjudgeable и needsRelevanceOf', () => {
    it('исход нет или другой — судить можно', () => {
        expect(
            isNeedsUnjudgeable({ needsRelevance: null, outcome: null }),
        ).toBe(false);
        expect(
            isNeedsUnjudgeable({ needsRelevance: 50, outcome: 'refused' }),
        ).toBe(false);
    });

    it('причина: раздел неактуален главнее обрыва связи; обрыв при актуальном разделе — connection_lost', () => {
        expect(
            needsUnjudgeableReason({
                needsRelevance: 0,
                outcome: 'connection_lost',
            }),
        ).toBe('section_irrelevant');
        expect(
            needsUnjudgeableReason({
                needsRelevance: 80,
                outcome: 'connection_lost',
            }),
        ).toBe('connection_lost');
        expect(
            needsUnjudgeableReason({
                needsRelevance: null,
                outcome: 'connection_lost',
            }),
        ).toBe('connection_lost');
        expect(
            needsUnjudgeableReason({ needsRelevance: 80, outcome: 'refused' }),
        ).toBeNull();
    });

    it('актуальность раздела «Потребности» из разделов разбора', () => {
        expect(CALL_BADGE_NEEDS_SECTION).toBe('NEEDS');
        expect(
            needsRelevanceOf([
                { section: 'GREETING', relevance: 100 },
                { section: 'NEEDS', relevance: 40 },
            ]),
        ).toBe(40);
        expect(needsRelevanceOf([{ section: 'PRICE', relevance: 10 }])).toBe(
            null,
        );
    });
});
