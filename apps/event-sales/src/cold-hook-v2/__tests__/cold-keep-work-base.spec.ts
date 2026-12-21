import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { queueKeepWorkBase } from '../lib/cold-keep-work-base';

/** Основная работающего (keepWork): обновляется, только если есть что писать. */
const make = () => {
    const update = jest.fn();
    const bitrix = { batch: { deal: { update } } } as unknown as BitrixService;
    const queue = jest.fn((fn: () => unknown) => fn());
    const buffer = { queue } as unknown as SalesBatchGroupBuffer;
    const logger = { log: jest.fn() } as unknown as Logger;
    return { update, queue, bitrix, buffer, logger };
};
const baseDeal = { ID: '500' } as unknown as IBXDeal;

describe('queueKeepWorkBase', () => {
    it('основной нет — null, ничего не пишем', () => {
        const { bitrix, buffer, logger, queue } = make();
        expect(
            queueKeepWorkBase({
                bitrix,
                logger,
                buffer,
                baseDeal: null,
                fields: {},
                key: '7',
            }),
        ).toBeNull();
        expect(queue).not.toHaveBeenCalled();
    });

    it('писать нечего — id для ссылок, обновления нет', () => {
        const { bitrix, buffer, logger, queue } = make();
        expect(
            queueKeepWorkBase({
                bitrix,
                logger,
                buffer,
                baseDeal,
                fields: {},
                key: '7',
            }),
        ).toBe('500');
        expect(queue).not.toHaveBeenCalled();
    });

    it('есть поля — одно обновление основной тем же ключом, что и обычный старт', () => {
        const { update, bitrix, buffer, logger } = make();
        const fields = {
            UF_CRM_OP_MHISTORY: ['…'],
        } as unknown as Partial<IBXDeal>;
        expect(
            queueKeepWorkBase({
                bitrix,
                logger,
                buffer,
                baseDeal,
                fields,
                key: '7',
            }),
        ).toBe('500');
        expect(update).toHaveBeenCalledWith(
            'update_base_deal_500',
            500,
            fields,
        );
    });
});
