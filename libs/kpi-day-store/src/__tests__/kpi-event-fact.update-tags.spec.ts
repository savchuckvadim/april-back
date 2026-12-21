import { KpiEventFactRepository } from '../repositories/kpi-event-fact.repository';

/**
 * Точечная правка признаков строк хранилища после «Изменить признаки»:
 * одним updateMany по порталу и элементам, другие поля не трогаются.
 */
describe('KpiEventFactRepository.updateTags', () => {
    const makeRepository = (count: number) => {
        const updateMany = jest.fn().mockResolvedValue({ count });
        const repository = new KpiEventFactRepository({
            kpiEventFact: { updateMany },
        } as never);
        return { repository, updateMany };
    };

    it('обновляет признаки и время сверки строк элементов портала', async () => {
        const { repository, updateMany } = makeRepository(2);
        const syncedAt = new Date('2026-12-21T09:00:00.000Z');

        const count = await repository.updateTags(
            7n,
            [101, 102],
            ['vip', 'sale_src_xo'],
            syncedAt,
        );

        expect(count).toBe(2);
        expect(updateMany).toHaveBeenCalledWith({
            where: { portalId: 7n, elementId: { in: [101n, 102n] } },
            data: { tags: ['vip', 'sale_src_xo'], syncedAt },
        });
    });

    it('строки ещё нет в хранилище — 0 без ошибки (возьмёт дочитка)', async () => {
        const { repository } = makeRepository(0);

        expect(await repository.updateTags(7n, [101], [], new Date())).toBe(0);
    });

    it('без элементов — в базу не ходит', async () => {
        const { repository, updateMany } = makeRepository(0);

        expect(await repository.updateTags(7n, [], ['vip'], new Date())).toBe(
            0,
        );
        expect(updateMany).not.toHaveBeenCalled();
    });
});
