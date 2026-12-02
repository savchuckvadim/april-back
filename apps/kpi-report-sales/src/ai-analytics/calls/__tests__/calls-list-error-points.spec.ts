import { filterByBadges, pointFacets } from '../calls-list-badges.filter';
import { pointDefOf as pointDefOfCheckpoint } from '../calls-list-points.provider';
import { pointStatusAt } from '../calls-list-points.util';
import { presentItemBadges } from '../calls-list.presenter';
import {
    badgeContextOf,
    pointDefOf,
    pointsOf,
    rowOf,
} from './calls-list.fixtures';

const CODES = ['pres.needs', 'pres.demo_swap'];
/** В разборе pres.demo_swap был пунктом-ошибкой. */
const ERRORS = ['pres.demo_swap'];

/**
 * Пункты-ошибки методики в списке разборов (01.12.2026): плашка строки —
 * когда ошибка БЫЛА («исполнен»), а не когда её не было; фасет несёт вид
 * пункта и тон состояний, чтобы фронт подписал и покрасил их по смыслу.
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
                    points: pointsOf(CODES, statuses, ERRORS),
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

    it('описание пункта из конфига: вид только у ошибки; фасет передаёт вид и тон состояний', () => {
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
                    points: pointsOf(
                        CODES,
                        { 'pres.demo_swap': 'done' },
                        ERRORS,
                    ),
                }),
            ],
            { badges: [], points: [] },
            points,
            null,
        );
        expect(
            facets.map(facet => [
                facet.code,
                facet.kind,
                facet.done,
                facet.doneTone,
                facet.missedTone,
            ]),
        ).toEqual([
            ['pres.needs', undefined, 0, 'good', 'bad'],
            ['pres.demo_swap', 'error', 1, 'bad', 'good'],
        ]);
    });
});

/**
 * Вид пункта сменился, код прежний (правка ревью 02.12.2026): статус в
 * записи строки хранится по коду, вид — регистром символа. Старое
 * «выполнен» проверки при пункте, ставшем ошибкой, — «не проверялся»: ни
 * плашки, ни фильтра, ни счёта в фасете.
 */
describe('раздел «Разборы звонков»: вид пункта в разборе и в методике', () => {
    const nowError = [
        pointDefOf('pres.needs', { main: true }),
        pointDefOf('pres.demo_swap', { main: true, kind: 'error' }),
    ];
    const context = badgeContextOf(nowError, CODES);
    /** Разбор сделан, когда pres.demo_swap был проверкой. */
    const oldRow = rowOf('1', {
        callType: 'presentation',
        points: pointsOf(CODES, {
            'pres.needs': 'done',
            'pres.demo_swap': 'done',
        }),
    });

    it('запись: вид — регистром, чужой вид читается как «не проверялся»', () => {
        const encoded = pointsOf(
            CODES,
            { 'pres.needs': 'missed', 'pres.demo_swap': 'done' },
            ERRORS,
        );
        expect(encoded).toBe('mD');
        expect(pointStatusAt(encoded, 1, 'error')).toBe('done');
        expect(pointStatusAt(encoded, 1)).toBeNull();
        expect(pointStatusAt(encoded, 0)).toBe('missed');
        expect(pointStatusAt(encoded, 0, 'error')).toBeNull();
    });

    it('плашка не зажигается: старое «выполнен» проверки — не «ошибка была»', () => {
        expect(
            presentItemBadges(oldRow, {
                points: context,
                mainOverride: null,
            }).map(badge => badge.id),
        ).toEqual([]);
    });

    it('фильтр и фасет: звонок со старым видом пункта не попадает ни в одно состояние', () => {
        expect(
            filterByBadges(
                [oldRow],
                {
                    badges: [],
                    points: [{ code: 'pres.demo_swap', state: 'done' }],
                },
                context,
            ),
        ).toEqual([]);
        const facet = pointFacets(
            [oldRow],
            { badges: [], points: [] },
            context,
            null,
        ).find(item => item.code === 'pres.demo_swap');
        expect([facet?.done, facet?.missed]).toEqual([0, 0]);
    });
});
