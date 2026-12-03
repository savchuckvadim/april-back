import { readCallPageAnalysis } from '../../call-page/call-page-analysis.reader';
import { buildCallPageFacts } from '../../call-page/call-page-facts.presenter';
import { CALL_PAGE_FACT_LABELS } from '../../call-page/call-page.const';
import type { CallPageContent } from '../../call-page/dto/call-page.dto';
import { applyView, callViewOf, DEFAULT_CALL_VIEW } from './call-view.fixtures';
import { fullPage } from './call-page-view.fixture';

/**
 * Строки чек-листов по пунктам (`lines`) едут вместе со строкой итогов:
 * вид разбора их не трогает, а скрытые чек-листы убирают вместе со строкой.
 */
const linesOf = (page: Pick<CallPageContent, 'facts'>) =>
    Object.fromEntries(page.facts.map(fact => [fact.label, fact.lines]));

/** Карточка, где оба чек-листа не оценены (связь прервалась), а текст есть. */
function unratedChecklistsPage(): CallPageContent {
    const view = readCallPageAnalysis({
        callType: 'presentation',
        hvostDone: null,
        hvostAnalysis:
            '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравилось\n' +
            '5. ВЫХОД НА РЕШЕНИЕ — не дошли: связь прервалась.',
        fiveKDone: null,
        fiveKAnalysis: 'КОЛЛЕГИ — не дошли: связь прервалась.',
    });
    if (view === null) throw new Error('разбор не прочитан');
    return { ...fullPage(), facts: buildCallPageFacts(view) };
}

describe('applyCallViewToPage: строки чек-листов по пунктам', () => {
    it.each([
        ['значения по умолчанию', DEFAULT_CALL_VIEW],
        ['оценки скрыты', callViewOf({ hideScores: true })],
        ['общий разбор скрыт', callViewOf({ hideBase: true })],
        [
            'рекомендации не отданы',
            callViewOf({
                recommendations: 'leaders',
                recommendationsShown: false,
            }),
        ],
        ['без числа методики', callViewOf({ summaryNumber: false })],
    ])('%s — строки чек-листов на месте', (_title, view) => {
        const page = fullPage();
        const lines = linesOf(applyView(page, view));

        expect(lines[CALL_PAGE_FACT_LABELS.hvost]).toEqual(
            linesOf(page)[CALL_PAGE_FACT_LABELS.hvost],
        );
        expect(lines[CALL_PAGE_FACT_LABELS.fiveK]).toEqual(
            linesOf(page)[CALL_PAGE_FACT_LABELS.fiveK],
        );
        expect(lines[CALL_PAGE_FACT_LABELS.fiveK]).toHaveLength(3);
    });

    it('чек-листы скрыты — строк пунктов нет ни в одной строке итогов', () => {
        const result = applyView(
            fullPage(),
            callViewOf({ hideChecklists: true }),
        );

        expect(result.facts.every(fact => fact.lines.length === 0)).toBe(true);
        expect(JSON.stringify(result)).not.toMatch(/ЖЕЛАНИЕ РАБОТАТЬ|КОЛЛЕГИ/);
    });

    it('чек-листы скрыты — строки «не оценён» уходят вместе со строками пунктов', () => {
        const checklists: string[] = [
            CALL_PAGE_FACT_LABELS.hvost,
            CALL_PAGE_FACT_LABELS.fiveK,
        ];
        const shown = applyView(unratedChecklistsPage(), DEFAULT_CALL_VIEW);
        const rows = shown.facts.filter(fact =>
            checklists.includes(fact.label),
        );
        expect(rows.map(fact => [fact.label, fact.tone])).toEqual([
            [CALL_PAGE_FACT_LABELS.hvost, 'neutral'],
            [CALL_PAGE_FACT_LABELS.fiveK, 'neutral'],
        ]);
        expect(rows.every(fact => fact.value.startsWith('не оценён.'))).toBe(
            true,
        );
        expect(rows.every(fact => fact.lines.length > 0)).toBe(true);

        const hidden = applyView(
            unratedChecklistsPage(),
            callViewOf({ hideChecklists: true }),
        );
        expect(
            hidden.facts.filter(fact => checklists.includes(fact.label)),
        ).toEqual([]);
        expect(hidden.facts.every(fact => fact.lines.length === 0)).toBe(true);
        expect(JSON.stringify(hidden.facts)).not.toMatch(
            /не оценён|ЖЕЛАНИЕ РАБОТАТЬ|КОЛЛЕГИ/,
        );
    });

    it('оценки скрыты — у «Продвижения сделки» строк по пунктам нет и не появилось', () => {
        const result = applyView(fullPage(), callViewOf({ hideScores: true }));
        const progress = result.facts.find(
            fact => fact.label === CALL_PAGE_FACT_LABELS.dealProgress,
        );
        expect(progress?.lines).toEqual([]);
    });
});
