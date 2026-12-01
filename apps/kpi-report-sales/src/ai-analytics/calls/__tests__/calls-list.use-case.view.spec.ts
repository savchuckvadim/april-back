import { CALL_VIEW_DEFAULTS } from '@lib/portal-lib/store/app-settings';
import { indexOf, rowOf } from './calls-list.fixtures';
import { DOMAIN, dtoOf, harness, LEADER } from './calls-list.use-case.harness';

/**
 * Три звонка менеджера 447 с РАЗНЫМИ оценками: порядок по оценке и по дате
 * различаются, поэтому подмена порядка видна на деле.
 * По дате (новее раньше): c, b, a. По оценке (выше раньше): a, c, b.
 */
const SCORED_INDEX = indexOf([
    rowOf('a', { startedAt: '2026-11-03T08:00:00Z', aiScore: 9 }),
    rowOf('b', { startedAt: '2026-11-04T08:00:00Z', aiScore: 2 }),
    rowOf('c', { startedAt: '2026-11-05T08:00:00Z', aiScore: 5 }),
]);

const HIDE_SCORES = { ...CALL_VIEW_DEFAULTS, hideScores: true };

/**
 * Вид разбора портала в списке «Разборы звонков»: по умолчанию ответ как
 * был, со скрытыми оценками — без оценок, и отбор и порядок по оценке не
 * действуют.
 */
describe('CallsListUseCase: вид разбора портала', () => {
    it('по умолчанию — оценки на месте, в ответе view прежнего вида', async () => {
        const { useCase, portalView } = harness();

        const result = await useCase.execute(dtoOf(), LEADER);

        expect(portalView.read).toHaveBeenCalledTimes(1);
        expect(portalView.read).toHaveBeenCalledWith(DOMAIN);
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

    it('по умолчанию отбор и порядок по оценке работают как раньше', async () => {
        const { useCase } = harness(undefined, { index: SCORED_INDEX });

        const sorted = await useCase.execute(
            dtoOf({ sort: 'score_desc' }),
            LEADER,
        );
        expect(sorted.items.map(item => item.transcriptionId)).toEqual([
            'a',
            'c',
            'b',
        ]);

        const filtered = await useCase.execute(dtoOf({ scoreMin: 6 }), LEADER);
        expect(filtered.items.map(item => item.transcriptionId)).toEqual(['a']);
    });

    it('оценки скрыты — порядок по оценке заменён порядком по дате, отбор по оценке не действует', async () => {
        const { useCase } = harness(undefined, {
            index: SCORED_INDEX,
            callView: HIDE_SCORES,
        });

        const sorted = await useCase.execute(
            dtoOf({ sort: 'score_desc' }),
            LEADER,
        );
        expect(sorted.items.map(item => item.transcriptionId)).toEqual([
            'c',
            'b',
            'a',
        ]);

        const filtered = await useCase.execute(
            dtoOf({ scoreMin: 6, scoreMax: 10 }),
            LEADER,
        );
        expect(filtered.total).toBe(3);
        expect(filtered.items.every(item => item.aiScore === null)).toBe(true);
    });

    it('оценки скрыты — у строк нет оценок и оценок руководителей, скрытые бейджи не отбирают', async () => {
        const { useCase } = harness(undefined, { callView: HIDE_SCORES });

        const result = await useCase.execute(
            dtoOf({ badges: ['capped', 'weak_needs'] }),
            LEADER,
        );

        expect(result.total).toBe(3);
        const reviewed = result.items.find(
            item => item.transcriptionId === '3',
        );
        expect(reviewed?.reviews).toMatchObject({
            count: 1,
            disagreeCount: 1,
            avgLeaderScore: null,
            mine: { leaderScore: null, agree: false },
        });
        const facetIds = result.facets.badges.map(badge => badge.id);
        expect(facetIds).not.toContain('capped');
        expect(facetIds.filter(id => id.startsWith('weak_'))).toEqual([]);
        expect(facetIds).toContain('progress_low');
        expect(result.view.hideScores).toBe(true);
    });

    it('общий разбор скрыт — фасетов «Слабо: раздел» нет, оценки на месте', async () => {
        const { useCase } = harness(undefined, {
            callView: { ...CALL_VIEW_DEFAULTS, hideBase: true },
        });

        const result = await useCase.execute(dtoOf(), LEADER);

        expect(
            result.facets.badges.filter(badge => badge.id.startsWith('weak_')),
        ).toEqual([]);
        expect(result.items.map(item => item.aiScore)).toEqual([5, 5, 5]);
    });
});
