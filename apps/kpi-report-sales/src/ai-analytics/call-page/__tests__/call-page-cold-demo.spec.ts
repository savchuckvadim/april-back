import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';
import {
    buildCallPageSectionHighlights,
    presentCallPageSections,
} from '../call-page-sections.presenter';
import type { CallPageAnalysisView } from '../call-page.types';

/**
 * Правило портала «холодный звонок — цель показ» (cold_demo): приём разбора
 * делает раздел «Выявление потребностей» неактуальным —
 * `{ section: 'NEEDS', relevance: 0 }` — и убирает признак `needsFound`
 * («не оценивалось»). Страница звонка такой раздел не показывает и не
 * подсвечивает, а факт «Потребности» не показывает вовсе (не «не
 * выявлены»): правок страницы правило не требует.
 */

const SEGMENTS = ['Здравствуйте, компания Гарант.'].map((text, index) => ({
    index,
    startSec: null,
    endSec: null,
    speaker: null,
    text,
}));

const viewOf = (userResult: Record<string, unknown>): CallPageAnalysisView => {
    const view = readCallPageAnalysis(userResult);
    if (view === null) throw new Error('разбор не прочитан');
    return view;
};

/** Разбор холодного звонка после правила: потребности не оценивались. */
const RULED = {
    callType: 'cold',
    versions: { rules: 'cold-demo@1' },
    sections: [
        {
            section: 'GREETING',
            relevance: 100,
            score: 8,
            asWas: 'компания Гарант',
        },
        { section: 'NEEDS', relevance: 0 },
    ],
};

/**
 * Тот же звонок без правила: раздел потребностей актуален, модель сказала
 * «не выявлены».
 */
const UNRULED = {
    callType: 'cold',
    needsFound: false,
    sections: [
        RULED.sections[0],
        {
            section: 'NEEDS',
            relevance: 100,
            score: 3,
            asWas: 'расскажу о системе',
        },
    ],
};

const needsFactOf = (view: CallPageAnalysisView) =>
    buildCallPageFacts(view).find(item => item.label === 'Потребности');

describe('страница звонка: разбор с правилом холодного звонка', () => {
    it('неактуальный раздел потребностей не показывается и не подсвечивается', () => {
        const { sections } = viewOf(RULED);
        const { sectionIds } = buildCallPageSectionHighlights(
            sections,
            SEGMENTS,
        );
        const shown = presentCallPageSections(sections, sectionIds);

        expect(sectionIds[1]).toBeNull();
        expect(shown).toHaveLength(1);
        expect(shown[0]?.score).toBe(8);
    });

    it('факт «Потребности»: не оценивались — факта нет (не «не выявлены»); без правила — «не выявлены»', () => {
        expect(viewOf(RULED).needsFound).toBeNull();
        expect(needsFactOf(viewOf(RULED))).toBeUndefined();

        const old = needsFactOf(viewOf(UNRULED));
        expect(old).toMatchObject({ value: 'не выявлены', tone: 'bad' });
    });

    it('признак «не выявлены» остался при неактуальном разделе — «не оценивались», без красного (общее правило списка и страницы)', () => {
        const kept = needsFactOf(viewOf({ ...RULED, needsFound: false }));

        expect(kept).toMatchObject({
            value: 'не оценивались',
            tone: 'neutral',
        });
    });
});
