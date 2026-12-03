import {
    goalAnalysis,
    goalPageOf,
} from '../../call-page/__tests__/call-page-goal.fixture';
import { applyView, callViewOf } from './call-view.fixtures';

/**
 * Вид разбора портала и блок цели (03.12.2026): «Число в итоге по методике»
 * выключено — у уровней нет «выполнено N из M»; остальные настройки блок
 * цели не трогают, раскладка (`mode`) только передаётся во `view`.
 */
describe('вид разбора: блок цели', () => {
    const page = goalPageOf(goalAnalysis());

    it('число в итоге выключено — met и total уровней null, остальное как было', () => {
        const result = applyView(page, callViewOf({ summaryNumber: false }));
        const goal = result.methodology?.goal;
        expect(goal?.levels.map(level => [level.met, level.total])).toEqual([
            [null, null],
            [null, null],
        ]);
        expect(goal).toEqual({
            ...page.methodology?.goal,
            levels: page.methodology?.goal?.levels.map(level => ({
                ...level,
                met: null,
                total: null,
            })),
        });
        expect(result.methodology?.groups).toEqual(page.methodology?.groups);
        // Исходная карточка не меняется.
        expect(page.methodology?.goal?.levels[0].met).toBe(1);
    });

    it('остальные настройки и раскладка «от цели» блок цели и группы не трогают', () => {
        const result = applyView(
            page,
            callViewOf({
                mode: 'goal',
                hideScores: true,
                hideBase: true,
                hideChecklists: true,
                recommendations: 'none',
                recommendationsShown: false,
            }),
        );
        expect(result.methodology?.goal).toEqual(page.methodology?.goal);
        expect(result.methodology?.groups).toEqual(page.methodology?.groups);
        expect(result.view.mode).toBe('goal');
    });
});
