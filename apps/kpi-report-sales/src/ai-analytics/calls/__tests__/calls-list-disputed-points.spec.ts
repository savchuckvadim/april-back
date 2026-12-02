import { filterByBadges, pointFacets } from '../calls-list-badges.filter';
import { encodePoints, pointStatusAt } from '../calls-list-points.util';
import { presentItemBadges } from '../calls-list.presenter';
import { badgeContextOf, pointDefOf, rowOf } from './calls-list.fixtures';

const CODES = ['pres.demo_swap', 'pres.needs'];

/**
 * Спорные пункты в списке разборов (проверка вердиктов, 02.12.2026):
 * спорный вердикт не зажигает плашку ни как «исполнен», ни как «не
 * исполнен» — в фильтрах и фасетах пункт «не проверялся».
 */
describe('раздел «Разборы звонков»: спорные пункты', () => {
    const defs = [
        pointDefOf('pres.needs', { main: true }),
        pointDefOf('pres.demo_swap', { main: true, kind: 'error' }),
    ];
    const context = badgeContextOf(defs, CODES);
    /** Ошибка «была» и проверка «пропущена» — но обе спорные. */
    const disputedRow = rowOf('1', {
        callType: 'presentation',
        points: encodePoints(
            [
                {
                    code: 'pres.demo_swap',
                    status: 'done',
                    kind: 'error',
                    disputed: true,
                },
                { code: 'pres.needs', status: 'done', disputed: true },
            ],
            CODES,
        ),
    });

    it('запись строки: у спорного свой символ, статус читается как «не проверялся»', () => {
        expect(disputedRow.points).toBe('ss');
        expect(pointStatusAt(disputedRow.points, 0, 'error')).toBeNull();
        expect(pointStatusAt(disputedRow.points, 1)).toBeNull();
    });

    it('плашка строки не зажигается: ни «ошибка была», ни «пропущен»', () => {
        expect(
            presentItemBadges(disputedRow, {
                points: context,
                mainOverride: null,
            }),
        ).toEqual([]);
    });

    it('фильтры по состоянию и фасеты не считают спорный пункт ни исполненным, ни неисполненным', () => {
        for (const state of ['done', 'missed'] as const) {
            expect(
                filterByBadges(
                    [disputedRow],
                    {
                        badges: [],
                        points: [{ code: 'pres.needs', state }],
                    },
                    context,
                ),
            ).toEqual([]);
        }
        expect(
            pointFacets(
                [disputedRow],
                { badges: [], points: [] },
                context,
                null,
            ).map(facet => [facet.code, facet.done, facet.missed]),
        ).toEqual([
            ['pres.needs', 0, 0],
            ['pres.demo_swap', 0, 0],
        ]);
    });
});
