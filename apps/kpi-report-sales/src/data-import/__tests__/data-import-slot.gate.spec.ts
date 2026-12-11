import { QueueLaneService } from '@/modules/queue';
import { DataImportSlotGate } from '../queue/data-import-slot.gate';

const lane = () => ({
    status: 'acquired' as const,
    release: jest.fn().mockResolvedValue(undefined),
    renew: jest.fn().mockResolvedValue(true),
});

describe('DataImportSlotGate', () => {
    it('замок загрузки + место портала; release снимает оба, renew продлевает оба', async () => {
        const lock = lane();
        const place = lane();
        const lanes = {
            acquire: jest.fn().mockResolvedValue(lock),
            acquireOneOf: jest.fn().mockResolvedValue(place),
        };
        const result = await new DataImportSlotGate(
            lanes as unknown as QueueLaneService,
        ).enter('Garant.bitrix24.ru', 'imp1', 3);
        expect(lanes.acquire).toHaveBeenCalledWith({
            queue: 'kpi-data-import',
            lane: 'garant.bitrix24.ru:import:imp1',
        });
        expect(lanes.acquireOneOf).toHaveBeenCalledWith({
            queue: 'kpi-data-import',
            lane: 'garant.bitrix24.ru:slot',
            capacity: 3,
        });
        if (result.status !== 'acquired') throw new Error('ожидалось место');
        expect(await result.slot.renew()).toBe(true);
        place.renew.mockResolvedValueOnce(false);
        expect(await result.slot.renew()).toBe(false);
        await result.slot.release();
        expect(lock.release).toHaveBeenCalled();
        expect(place.release).toHaveBeenCalled();
    });

    it('мест портала нет — замок загрузки возвращается, ответ busy', async () => {
        const lock = lane();
        const lanes = {
            acquire: jest.fn().mockResolvedValue(lock),
            acquireOneOf: jest.fn().mockResolvedValue({ status: 'busy' }),
        };
        const result = await new DataImportSlotGate(
            lanes as unknown as QueueLaneService,
        ).enter('a.bitrix24.ru', 'imp1', 1);
        expect(result).toEqual({ status: 'busy', reason: 'portal-busy' });
        expect(lock.release).toHaveBeenCalled();
    });

    it('та же загрузка уже идёт — busy без попытки занять место портала', async () => {
        const lanes = {
            acquire: jest.fn().mockResolvedValue({ status: 'busy' }),
            acquireOneOf: jest.fn(),
        };
        const result = await new DataImportSlotGate(
            lanes as unknown as QueueLaneService,
        ).enter('a.bitrix24.ru', 'imp1', 1);
        expect(result.status).toBe('busy');
        expect(lanes.acquireOneOf).not.toHaveBeenCalled();
    });
});
