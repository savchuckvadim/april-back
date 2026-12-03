import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';
import type { CallPageAnalysisView } from '../call-page.types';

/**
 * Правило портала «чек-листы при обрыве связи» (connection_lost): при исходе
 * «связь прервалась» приём переводит итоги «Хвоста» и 5К в «не оценён»
 * (null). Страница звонка строки «Чек-лист …» с итогом null не показывает —
 * «не оценено» не превращается в «не выполнен»; правок страницы правило не
 * требует.
 */

const viewOf = (userResult: Record<string, unknown>): CallPageAnalysisView => {
    const view = readCallPageAnalysis(userResult);
    if (view === null) throw new Error('разбор не прочитан');
    return view;
};

const PRESENTATION = {
    callType: 'presentation',
    outcome: 'connection_lost',
    hvostAnalysis:
        '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не дошли: связь прервалась.\n' +
        'ИТОГ: не оценён — связь прервалась.',
    fiveKAnalysis:
        'КОНКУРЕНТ — не дошли: связь прервалась.\n' +
        'ИТОГ: не оценён — связь прервалась.',
};

const checklistFacts = (view: CallPageAnalysisView) =>
    buildCallPageFacts(view).filter(item => /чек-лист/i.test(item.label));

describe('страница звонка: чек-листы при обрыве связи', () => {
    it('итоги «не оценён» (null) — строк «Чек-лист …» нет, а не «не выполнен»', () => {
        const view = viewOf({
            ...PRESENTATION,
            hvostDone: null,
            fiveKDone: null,
            versions: { rules: 'connection-lost@1' },
        });

        expect(view.hvostDone).toBeNull();
        expect(checklistFacts(view)).toEqual([]);
    });

    it('без правила итог «нет» — строка «не выполнен», как раньше', () => {
        const facts = checklistFacts(
            viewOf({ ...PRESENTATION, hvostDone: false, fiveKDone: false }),
        );

        expect(facts.map(item => item.tone)).toEqual(['bad', 'bad']);
        expect(facts[0]?.value).toMatch(/^не выполнен/);
    });
});
