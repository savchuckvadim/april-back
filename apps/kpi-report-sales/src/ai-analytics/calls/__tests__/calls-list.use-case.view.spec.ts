import { CALL_VIEW_DEFAULTS } from '@lib/portal-lib/store/app-settings';
import { DOMAIN, dtoOf, harness, LEADER } from './calls-list.use-case.harness';

/**
 * Вид разбора портала в списке «Разборы звонков»: по умолчанию ответ как
 * был, со скрытыми оценками — без оценок, и отбор по оценке не действует.
 */
describe('CallsListUseCase: вид разбора портала', () => {
    it('по умолчанию — оценки на месте, в ответе view прежнего вида', async () => {
        const { useCase, portalView } = harness();

        const result = await useCase.execute(dtoOf(), LEADER);

        expect(portalView.callView).toHaveBeenCalledWith(DOMAIN);
        expect(result.view).toEqual({
            ...CALL_VIEW_DEFAULTS,
            recommendationsShown: true,
        });
        expect(result.items.map(item => item.aiScore)).toEqual([5, 5, 5]);
        const reviewed = result.items.find(
            item => item.transcriptionId === '3',
        );
        expect(reviewed?.reviews).toMatchObject({
            avgLeaderScore: 3,
            mine: { leaderScore: 3 },
        });
    });

    it('по умолчанию отбор по оценке работает как раньше', async () => {
        const { useCase } = harness();
        const result = await useCase.execute(dtoOf({ scoreMin: 6 }), LEADER);
        expect(result.total).toBe(0);
    });

    it('оценки скрыты — у строк нет оценок, отбор по оценке не действует', async () => {
        const { useCase } = harness(undefined, undefined, {
            ...CALL_VIEW_DEFAULTS,
            hideScores: true,
        });

        const result = await useCase.execute(
            dtoOf({ scoreMin: 6, sort: 'score_desc', badges: ['capped'] }),
            LEADER,
        );

        expect(result.total).toBe(3);
        expect(result.items.map(item => item.transcriptionId)).toEqual([
            '4',
            '3',
            '1',
        ]);
        expect(result.items.every(item => item.aiScore === null)).toBe(true);
        const reviewed = result.items.find(
            item => item.transcriptionId === '3',
        );
        expect(reviewed?.reviews).toMatchObject({
            count: 1,
            disagreeCount: 1,
            avgLeaderScore: null,
            mine: { leaderScore: null, agree: false },
        });
        expect(result.facets.badges.map(badge => badge.id)).not.toContain(
            'capped',
        );
        expect(result.view.hideScores).toBe(true);
    });

    it('общий разбор скрыт — фасетов «Слабо: раздел» нет', async () => {
        const { useCase } = harness(undefined, undefined, {
            ...CALL_VIEW_DEFAULTS,
            hideBase: true,
        });

        const result = await useCase.execute(dtoOf(), LEADER);

        expect(
            result.facets.badges.filter(badge => badge.id.startsWith('weak_')),
        ).toEqual([]);
        expect(result.items.map(item => item.aiScore)).toEqual([5, 5, 5]);
    });
});
