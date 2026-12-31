import { BitrixService } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { COMPLECT_VARIANT_STAGE } from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import {
    ComplectVariantLifecycleService,
    isForwardMove,
} from '../services/complect-variant-lifecycle.service';

/**
 * Судьба варианта: уехал в поставку — «Успех», остался — «Не состоялся».
 * Сервис best-effort: любая дырка на портале даёт пропуск, а не исключение.
 */
describe('ComplectVariantLifecycleService', () => {
    const ENTITY_TYPE_ID = 1046;

    const portalModelWith = (
        smart: { entityTypeId: number } | undefined,
    ): PortalModel =>
        ({ getSmartByType: () => smart }) as unknown as PortalModel;

    /** stageById — текущая стадия элемента; по умолчанию «Черновик». */
    const makeBitrix = (stageById: Record<number, string | null> = {}) => {
        const itemGet = jest.fn().mockImplementation((id: string) => {
            const stageId =
                Number(id) in stageById
                    ? stageById[Number(id)]
                    : 'DT1046_3:DRAFT';
            return Promise.resolve({
                result: { item: { id: Number(id), stageId } },
            });
        });
        const itemUpdate = jest
            .fn()
            .mockImplementation((id: number) =>
                Promise.resolve({ result: { item: { id } } }),
            );

        const bitrix = {
            item: { get: itemGet, update: itemUpdate },
        } as unknown as BitrixService;

        return { bitrix, itemGet, itemUpdate };
    };

    const makeService = (bitrix: BitrixService) =>
        new ComplectVariantLifecycleService(
            bitrix,
            portalModelWith({ entityTypeId: ENTITY_TYPE_ID }),
        );

    it('уехавшие варианты закрываются успехом, стадия считается от текущей', async () => {
        const { bitrix, itemUpdate } = makeBitrix();
        const service = makeService(bitrix);

        const result = await service.markSuccess('d.ru', [5001, 5002]);

        expect(result).toEqual({ requested: 2, moved: 2, skipped: 0 });
        expect(itemUpdate).toHaveBeenCalledTimes(2);
        const [id, entityTypeId, fields] = itemUpdate.mock.calls[0] as [
            number,
            number,
            { stageId: string },
        ];
        expect(id).toBe(5001);
        expect(entityTypeId).toBe(ENTITY_TYPE_ID);
        // воронка берётся у элемента (здесь _3, а не дефолтная _1)
        expect(fields.stageId).toBe('DT1046_3:SUCCESS');
    });

    it('неуехавшие закрываются «Не состоялся», а не «Отклонён»', async () => {
        const { bitrix, itemUpdate } = makeBitrix();
        const service = makeService(bitrix);

        await service.markRejected('d.ru', [5003]);

        const [, , fields] = itemUpdate.mock.calls[0] as [
            number,
            number,
            { stageId: string },
        ];
        // «Отклонён» — ручное решение менеджера, робот его не пишет
        expect(fields.stageId).toBe('DT1046_3:FAILED');
        expect(fields.stageId).not.toContain('REJECTED');
    });

    it('«Не состоялся» не переписывает итог: «Успех», «Отклонён» и «Не состоялся» остаются как есть', async () => {
        const { bitrix, itemUpdate } = makeBitrix({
            5001: 'DT1046_3:SUCCESS',
            5002: 'DT1046_3:REJECTED',
            5003: 'DT1046_3:FAILED',
            5004: 'DT1046_3:CONTRACT',
        });
        const service = makeService(bitrix);

        const result = await service.markRejected(
            'd.ru',
            [5001, 5002, 5003, 5004],
        );

        // закрывается только вариант без итога
        expect(result).toEqual({ requested: 4, moved: 1, skipped: 3 });
        expect(itemUpdate).toHaveBeenCalledTimes(1);
        const [id, , fields] = itemUpdate.mock.calls[0] as [
            number,
            number,
            { stageId: string },
        ];
        expect(id).toBe(5004);
        expect(fields.stageId).toBe('DT1046_3:FAILED');
    });

    it('смарт на портале не установлен — тихо ничего не делаем', async () => {
        const { bitrix, itemGet, itemUpdate } = makeBitrix();
        const service = new ComplectVariantLifecycleService(
            bitrix,
            portalModelWith(undefined),
        );

        const result = await service.markSuccess('d.ru', [5001]);

        expect(result).toEqual({ requested: 1, moved: 0, skipped: 1 });
        expect(itemGet).not.toHaveBeenCalled();
        expect(itemUpdate).not.toHaveBeenCalled();
    });

    it('пустой список — в Битрикс не ходим вовсе', async () => {
        const { bitrix, itemGet } = makeBitrix();
        const service = makeService(bitrix);

        expect(await service.markSuccess('d.ru', [])).toEqual({
            requested: 0,
            moved: 0,
            skipped: 0,
        });
        expect(itemGet).not.toHaveBeenCalled();
    });

    it('у элемента нет стадии — двигать нечего, исключения нет', async () => {
        const { bitrix, itemUpdate } = makeBitrix({ 5001: null });
        const service = makeService(bitrix);

        expect(await service.markSuccess('d.ru', [5001])).toEqual({
            requested: 1,
            moved: 0,
            skipped: 1,
        });
        expect(itemUpdate).not.toHaveBeenCalled();
    });

    it('элемент уже на нужной стадии — лишний update не шлём', async () => {
        const { bitrix, itemUpdate } = makeBitrix({
            5001: 'DT1046_3:SUCCESS',
        });
        const service = makeService(bitrix);

        expect(await service.markSuccess('d.ru', [5001])).toEqual({
            requested: 1,
            moved: 0,
            skipped: 1,
        });
        expect(itemUpdate).not.toHaveBeenCalled();
    });

    it('падение по одному элементу не срывает остальные', async () => {
        const { bitrix, itemGet, itemUpdate } = makeBitrix();
        itemGet.mockRejectedValueOnce(new Error('403 access denied'));
        const service = makeService(bitrix);

        expect(await service.markSuccess('d.ru', [5001, 5002])).toEqual({
            requested: 2,
            moved: 1,
            skipped: 1,
        });
        expect(itemUpdate).toHaveBeenCalledTimes(1);
    });

    it('дубли id двигают элемент один раз', async () => {
        const { bitrix, itemUpdate } = makeBitrix();
        const service = makeService(bitrix);

        expect(await service.markSuccess('d.ru', [5001, 5001, 0])).toEqual({
            requested: 1,
            moved: 1,
            skipped: 0,
        });
        expect(itemUpdate).toHaveBeenCalledTimes(1);
    });

    it('markStage ставит любую стадию набора, не только финальные', async () => {
        const { bitrix, itemUpdate } = makeBitrix();
        const service = makeService(bitrix);

        await service.markStage('d.ru', [5001], COMPLECT_VARIANT_STAGE.OFFER);

        const [, , fields] = itemUpdate.mock.calls[0] as [
            number,
            number,
            { stageId: string },
        ];
        expect(fields.stageId).toBe('DT1046_3:OFFER');
    });

    it('участники, которых следующий период держит в работе: отказ снимается, «Успех» и «Согласование» остаются', async () => {
        const { bitrix, itemUpdate } = makeBitrix({
            7001: 'DT1046_3:REJECTED',
            7002: 'DT1046_3:FAILED',
            7003: 'DT1046_3:OFFER',
            7004: 'DT1046_3:SUCCESS',
            7005: 'DT1046_3:APPROVAL',
        });

        const ids = [7001, 7002, 7003, 7004, 7005];
        const result = await makeService(bitrix).markSupply(
            'd.ru',
            ids,
            new Set(ids),
        );

        expect(result).toEqual({ requested: 5, moved: 3, skipped: 2 });
        expect(itemUpdate).toHaveBeenCalledTimes(3);
        for (const id of [7001, 7002, 7003]) {
            expect(itemUpdate).toHaveBeenCalledWith(id, ENTITY_TYPE_ID, {
                stageId: 'DT1046_3:SUPPLY',
            });
        }
    });

    it.each([
        ['решений следующего периода нет', undefined],
        ['период решил только про соседа', new Set([7003])],
    ])(
        'участники, %s: отказ остаётся, вариант в работе идёт в «Поставку»',
        async (_label, reopenedIds) => {
            const { bitrix, itemUpdate } = makeBitrix({
                7001: 'DT1046_3:REJECTED',
                7002: 'DT1046_3:FAILED',
                7003: 'DT1046_3:OFFER',
            });

            const result = await makeService(bitrix).markSupply(
                'd.ru',
                [7001, 7002, 7003],
                reopenedIds,
            );

            expect(result).toEqual({ requested: 3, moved: 1, skipped: 2 });
            expect(itemUpdate.mock.calls).toEqual([
                [7003, ENTITY_TYPE_ID, { stageId: 'DT1046_3:SUPPLY' }],
            ]);
        },
    );

    it('только вперёд: черновик → КП ставится, договор и закрытые остаются, порядок по sort', async () => {
        const { bitrix, itemUpdate } = makeBitrix({
            7001: 'DT1046_3:DRAFT',
            7002: 'DT1046_3:CONTRACT',
            7003: 'DT1046_3:SUCCESS',
        });
        const service = makeService(bitrix);
        const result = await service.markStageForward(
            'd.ru',
            [7001, 7002, 7003],
            COMPLECT_VARIANT_STAGE.OFFER,
        );
        expect(result).toEqual({ requested: 3, moved: 1, skipped: 2 });
        expect(itemUpdate).toHaveBeenCalledTimes(1);
        const [id, , fields] = itemUpdate.mock.calls[0] as [
            number,
            number,
            { stageId: string },
        ];
        expect(id).toBe(7001);
        expect(fields.stageId).toBe('DT1046_3:OFFER');
        expect(
            isForwardMove(
                COMPLECT_VARIANT_STAGE.OFFER,
                COMPLECT_VARIANT_STAGE.SUPPLY,
            ),
        ).toBe(true);
        expect(
            isForwardMove(
                COMPLECT_VARIANT_STAGE.REJECTED,
                COMPLECT_VARIANT_STAGE.SUPPLY,
            ),
        ).toBe(false);
        expect(isForwardMove(null, COMPLECT_VARIANT_STAGE.OFFER)).toBe(true);
    });
});
