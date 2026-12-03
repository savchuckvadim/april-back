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

    it('оценки скрыты — у «Продвижения сделки» строк по пунктам нет и не появилось', () => {
        const result = applyView(fullPage(), callViewOf({ hideScores: true }));
        const progress = result.facts.find(
            fact => fact.label === CALL_PAGE_FACT_LABELS.dealProgress,
        );
        expect(progress?.lines).toEqual([]);
    });
});
