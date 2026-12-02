import { readCallPageAnalysis } from '../call-page-analysis.reader';
import {
    buildCallPageSectionHighlights,
    presentCallPageSections,
} from '../call-page-sections.presenter';

/**
 * Правило портала «холодный звонок — цель показ» (cold_demo, 02.12.2026):
 * приём разбора делает раздел «Выявление потребностей» неактуальным —
 * `{ section: 'NEEDS', relevance: 0 }`. Страница звонка такой раздел не
 * показывает и не подсвечивает: правок страницы правило не требует.
 */

const SEGMENTS = ['Здравствуйте, компания Гарант.'].map((text, index) => ({
    index,
    startSec: null,
    endSec: null,
    speaker: null,
    text,
}));

const sectionsOf = (userResult: Record<string, unknown>) => {
    const view = readCallPageAnalysis(userResult);
    if (view === null) throw new Error('разбор не прочитан');
    return view.sections;
};

describe('страница звонка: разбор с правилом холодного звонка', () => {
    it('неактуальный раздел потребностей не показывается и не подсвечивается', () => {
        const sections = sectionsOf({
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
        });
        const { sectionIds } = buildCallPageSectionHighlights(
            sections,
            SEGMENTS,
        );
        const shown = presentCallPageSections(sections, sectionIds);

        expect(sectionIds[1]).toBeNull();
        expect(shown).toHaveLength(1);
        expect(shown[0]?.score).toBe(8);
    });
});
