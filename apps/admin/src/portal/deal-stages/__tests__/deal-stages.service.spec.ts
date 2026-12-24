import { NotFoundException } from '@nestjs/common';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { DealStagesService } from '../services/deal-stages.service';

/**
 * Источник живых стадий воронки для настроек со стадией.
 *
 * Главное, что проверяем: стадия, которой НЕТ в каноне portal-lib
 * (владелец завёл руками, код сгенерировал Битрикс), возвращается с
 * `code: null`, но с рабочим `id` — ради таких стадий ручка и сделана.
 */
type Ctor = ConstructorParameters<typeof DealStagesService>;

interface StageRow {
    STATUS_ID: string;
    NAME: string;
    SEMANTICS?: string | null;
}

const GSR_STAGES: StageRow[] = [
    { STATUS_ID: 'C97:NEW', NAME: 'Новая' },
    { STATUS_ID: 'C97:UC_YJOC8K', NAME: 'Прозвон' },
    { STATUS_ID: 'C97:UC_8144OL', NAME: 'Дозвон' },
    { STATUS_ID: 'C97:COLD', NAME: 'Холодные' },
    { STATUS_ID: 'C97:WON', NAME: 'Успех', SEMANTICS: 'S' },
];

/** Слепок портала: канонические стадии есть, стадий Манго — нет. */
const categorySnapshot = {
    bitrixId: '97',
    name: 'ОП Основная',
    stages: [
        { bitrixId: 'NEW', code: 'sales_new' },
        { bitrixId: 'COLD', code: 'sales_cold' },
        { bitrixId: 'WON', code: 'sales_success' },
    ],
};

const makeService = (options?: {
    domain?: string | null;
    stages?: unknown;
    category?: unknown;
}): {
    service: DealStagesService;
    call: jest.Mock;
} => {
    const call = jest.fn().mockResolvedValue({
        result: options?.stages ?? GSR_STAGES,
    });
    const prisma = {
        portal: {
            findUnique: jest
                .fn()
                .mockResolvedValue(
                    options?.domain === null
                        ? null
                        : { domain: options?.domain ?? 'gsr.bitrix24.ru' },
                ),
        },
    };
    const pbxService = {
        init: jest.fn().mockResolvedValue({
            bitrix: { api: { call } },
            PortalModel: {
                getDealCategoryByCode: jest
                    .fn()
                    .mockReturnValue(
                        options && 'category' in options
                            ? options.category
                            : categorySnapshot,
                    ),
            },
        }),
    };
    const service = new DealStagesService(
        ...([prisma, pbxService] as unknown as Ctor),
    );
    return { service, call };
};

describe('DealStagesService', () => {
    it('стадию вне канона отдаёт с рабочим id и code: null', async () => {
        const { service } = makeService();

        const result = await service.list(
            5,
            PbxDealCategoryCodeEnum.sales_base,
        );

        const pozvon = result.stages.find(s => s.name === 'Прозвон');
        expect(pozvon).toEqual({
            id: 'C97:UC_YJOC8K',
            name: 'Прозвон',
            code: null,
            semantics: null,
        });
        const dozvon = result.stages.find(s => s.name === 'Дозвон');
        expect(dozvon?.id).toBe('C97:UC_8144OL');
        expect(dozvon?.code).toBeNull();
    });

    it('каноническим стадиям проставляет наш код', async () => {
        const { service } = makeService();

        const result = await service.list(
            5,
            PbxDealCategoryCodeEnum.sales_base,
        );

        expect(result.stages.find(s => s.id === 'C97:NEW')?.code).toBe(
            'sales_new',
        );
        expect(result.stages.find(s => s.id === 'C97:COLD')?.code).toBe(
            'sales_cold',
        );
    });

    it('отдаёт домен, воронку и семантику стадии', async () => {
        const { service, call } = makeService();

        const result = await service.list(
            5,
            PbxDealCategoryCodeEnum.sales_base,
        );

        expect(result.domain).toBe('gsr.bitrix24.ru');
        expect(result.categoryBitrixId).toBe('97');
        expect(result.categoryName).toBe('ОП Основная');
        expect(result.stages.find(s => s.id === 'C97:WON')?.semantics).toBe(
            'S',
        );
        expect(call).toHaveBeenCalledWith('crm.dealcategory.stage.list', {
            id: '97',
        });
    });

    it('у общей воронки (0) код стадии сверяется без префикса C0:', async () => {
        const { service } = makeService({
            category: {
                bitrixId: '0',
                name: 'Продажи',
                stages: [{ bitrixId: 'NEW', code: 'sales_new' }],
            },
            stages: [{ STATUS_ID: 'NEW', NAME: 'Новая' }],
        });

        const result = await service.list(
            5,
            PbxDealCategoryCodeEnum.sales_base,
        );

        expect(result.stages[0]).toMatchObject({
            id: 'NEW',
            code: 'sales_new',
        });
    });

    it('нет портала — 404, Битрикс не дёргается', async () => {
        const { service, call } = makeService({ domain: null });

        await expect(
            service.list(999, PbxDealCategoryCodeEnum.sales_base),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(call).not.toHaveBeenCalled();
    });

    it('воронки нет в слепке — 404 с кодом воронки', async () => {
        const { service } = makeService({ category: undefined });

        await expect(
            service.list(5, PbxDealCategoryCodeEnum.sales_base),
        ).rejects.toThrow(/sales_base/);
    });

    it('Битрикс вернул не массив — пустой список, без падения', async () => {
        const { service } = makeService({ stages: { unexpected: true } });

        const result = await service.list(
            5,
            PbxDealCategoryCodeEnum.sales_base,
        );

        expect(result.stages).toEqual([]);
    });
});
