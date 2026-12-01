import { pointFacets } from '../calls-list-badges.filter';
import { pointDefOf as pointDefOfCheckpoint } from '../calls-list-points.provider';
import { presentItemBadges } from '../calls-list.presenter';
import {
    badgeContextOf,
    pointDefOf,
    pointsOf,
    rowOf,
} from './calls-list.fixtures';

const CODES = ['pres.needs', 'pres.demo_swap'];

/**
 * Пункты-ошибки методики в списке разборов (01.12.2026): плашка строки —
 * когда ошибка БЫЛА («исполнен»), а не когда её не было; фасет несёт вид
 * пункта, чтобы фронт подписал состояния по смыслу.
 */
describe('раздел «Разборы звонков»: пункты-ошибки', () => {
    const defs = [
        pointDefOf('pres.needs', { main: true }),
        pointDefOf('pres.demo_swap', { main: true, kind: 'error' }),
    ];
    const points = { ...badgeContextOf(defs, CODES) };

    it('плашка строки: проверка — когда пропущена, ошибка — когда допущена', () => {
        const badgesOf = (statuses: Parameters<typeof pointsOf>[1]) =>
            presentItemBadges(
                rowOf('1', {
                    callType: 'presentation',
                    points: pointsOf(CODES, statuses),
                }),
                { points, mainOverride: null },
            ).map(badge => badge.id);

        expect(
            badgesOf({ 'pres.needs': 'missed', 'pres.demo_swap': 'done' }),
        ).toEqual(['m:pres.needs', 'm:pres.demo_swap']);
        expect(
            badgesOf({ 'pres.needs': 'done', 'pres.demo_swap': 'missed' }),
        ).toEqual([]);
    });

    it('описание пункта из конфига: вид только у ошибки; фасет передаёт вид дальше', () => {
        const base = {
            code: 'pres.demo_swap',
            title: 'Подменил совместный просмотр демо-доступом',
            types: ['presentation' as const],
            evidence: 'quote' as const,
            mandatory: true,
        };
        expect(pointDefOfCheckpoint({ ...base, kind: 'error' }).kind).toBe(
            'error',
        );
        expect('kind' in pointDefOfCheckpoint(base)).toBe(false);
        expect('kind' in pointDefOfCheckpoint({ ...base, kind: 'check' })).toBe(
            false,
        );

        const facets = pointFacets(
            [
                rowOf('1', {
                    points: pointsOf(CODES, { 'pres.demo_swap': 'done' }),
                }),
            ],
            { badges: [], points: [] },
            points,
            null,
        );
        expect(
            facets.map(facet => [facet.code, facet.kind, facet.done]),
        ).toEqual([
            ['pres.needs', undefined, 0],
            ['pres.demo_swap', 'error', 1],
        ]);
    });
});
