import { diffPortalMaps } from '../lib/diff-portal-maps.util';
import { flattenPortalMap } from '../lib/flatten-portal-map.util';
import { portalMap } from './portal-map.fixture';

const kinds = (...args: Parameters<typeof diffPortalMaps>) =>
    diffPortalMaps(...args).differences.map(({ kind, path }) => [kind, path]);

describe('сверка карт портала', () => {
    it('одинаковые карты — расхождений нет, сверены все разделы', () => {
        const { compared, differences } = diffPortalMaps(
            portalMap(),
            portalMap(),
        );

        expect(differences).toEqual([]);
        const sections = new Set(
            [...flattenPortalMap(portalMap()).keys()].map(
                path => path.split('.')[0],
            ),
        );
        expect([...sections].sort()).toEqual([
            'bitrixCallingTasksGroup',
            'bx_rq',
            'callingGroups',
            'company',
            'deals',
            'departament',
            'lists',
            'measures',
            'rpas',
            'smarts',
        ]);
        expect(compared).toBeGreaterThan(20);
    });

    it('строка и число, 0/1 и «нет/да» — одно значение', () => {
        const laravel = portalMap({
            bx_rq: [{ code: 'org', bitrix_id: '1', is_active: 1 }],
            departament: { group: 'sales', bitrixId: '5' },
        });

        expect(kinds(laravel, portalMap())).toEqual([]);
    });

    it('другой номер поля — changed', () => {
        const own = portalMap({
            company: {
                bitrixfields: [
                    { code: 'op_inn', bitrixId: '777', type: 'string' },
                ],
            },
        });

        expect(kinds(portalMap(), own)).toEqual([
            ['changed', 'company.fields.op_inn.bitrixId'],
            ['missing_own', 'company.fields.op_inn.items.op_inn_yes'],
        ]);
    });

    it('другое название смарта — changed: им называют элемент', () => {
        const withTitle = (title: string) =>
            portalMap({
                smarts: [
                    {
                        type: 'service_offer',
                        group: 'sales',
                        entityTypeId: 1042,
                        title,
                        name: 'service_offer',
                    },
                ],
            });

        expect(
            kinds(
                withTitle('Предложение на будущий период'),
                withTitle('Предложение'),
            ),
        ).toEqual([['changed', 'smarts.service_offer.sales.title']]);
    });

    it('раздел есть только в своей сборке — missing_laravel', () => {
        const laravel = portalMap({ rpas: [] });

        expect(kinds(laravel, portalMap())).toEqual([
            ['missing_laravel', 'rpas.supply.bitrixId'],
        ]);
    });

    it('отдела в своей сборке нет (в Laravel первый по списку) — видно', () => {
        const own = portalMap({ departament: undefined });

        expect(kinds(portalMap(), own)).toEqual([
            ['missing_own', 'departament.group'],
            ['missing_own', 'departament.bitrixId'],
        ]);
    });

    it('повтор кода: сверяется первое совпадение, как в коде', () => {
        const twice = (first: string, second: string) =>
            portalMap({
                contact: {
                    bitrixfields: [
                        { code: 'op_post', bitrixId: first, type: 'string' },
                        { code: 'op_post', bitrixId: second, type: 'string' },
                    ],
                },
            });

        expect(kinds(twice('A', 'B'), twice('A', 'C'))).toEqual([]);
        expect(kinds(twice('A', 'B'), twice('B', 'A'))).toEqual([
            ['changed', 'contact.fields.op_post.bitrixId'],
        ]);
    });

    it('другой порядок сделок — видно: код берёт и первую сделку', () => {
        const deals = portalMap().deals;
        const second = { code: 'tmc', bitrixfields: [], categories: [] };

        expect(
            kinds(
                portalMap({ deals: [...deals, second] }),
                portalMap({ deals: [second, ...deals] }),
            ),
        ).toEqual([
            ['changed', 'deals.#1'],
            ['changed', 'deals.#2'],
        ]);
    });
});
