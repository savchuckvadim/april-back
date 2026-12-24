import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { QueueLaneService } from '@lib/queue/concurrency/queue-lane.service';
import { POZVON_LANE, POZVON_LANE_RETRY_DELAY_MS } from '../pozvon.const';
import { PozvonLaneGate, PozvonLaneJobData } from '../queue/pozvon-lane.gate';

/**
 * Касса портала прозвона: занята — задание переложено, работа не идёт;
 * переложить не вышло — работа идёт без кассы, чтобы не потерять запуск.
 */

const makeJob = (add = jest.fn(() => Promise.resolve({}))) =>
    ({
        id: 1,
        name: 'pozvon-entity-window',
        timestamp: Date.now(),
        data: { domain: 'gsr.bitrix24.ru' },
        queue: { add },
    }) as unknown as Job<PozvonLaneJobData>;

describe('PozvonLaneGate', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('касса свободна — работа под кассой прозвона и освобождение после', async () => {
        const release = jest.fn(() => Promise.resolve());
        const acquire = jest.fn(() =>
            Promise.resolve({ status: 'acquired', release, renew: jest.fn() }),
        );
        const gate = new PozvonLaneGate({
            acquire,
        } as unknown as QueueLaneService);
        const work = jest.fn(() => Promise.resolve());
        await gate.run(makeJob(), work);
        expect(acquire).toHaveBeenCalledWith({
            queue: POZVON_LANE,
            lane: 'gsr.bitrix24.ru',
        });
        expect(work).toHaveBeenCalled();
        expect(release).toHaveBeenCalled();
    });

    it('касса занята — задание переложено с задержкой, работа не идёт', async () => {
        const acquire = jest.fn(() => Promise.resolve({ status: 'busy' }));
        const gate = new PozvonLaneGate({
            acquire,
        } as unknown as QueueLaneService);
        const add = jest.fn(() => Promise.resolve({}));
        const work = jest.fn(() => Promise.resolve());
        await gate.run(makeJob(add), work);
        expect(work).not.toHaveBeenCalled();
        expect(add).toHaveBeenCalledWith(
            'pozvon-entity-window',
            expect.objectContaining({
                lane: expect.objectContaining({ retries: 1 }) as unknown,
            }),
            expect.objectContaining({ delay: POZVON_LANE_RETRY_DELAY_MS }),
        );
    });

    it('переложить не вышло — работа идёт без кассы, запуск не теряется', async () => {
        const acquire = jest.fn(() => Promise.resolve({ status: 'busy' }));
        const gate = new PozvonLaneGate({
            acquire,
        } as unknown as QueueLaneService);
        const work = jest.fn(() => Promise.resolve());
        await gate.run(
            makeJob(jest.fn(() => Promise.reject(new Error('redis')))),
            work,
        );
        expect(work).toHaveBeenCalled();
    });

    it('работа упала — касса всё равно освобождается', async () => {
        const release = jest.fn(() => Promise.resolve());
        const acquire = jest.fn(() =>
            Promise.resolve({ status: 'acquired', release, renew: jest.fn() }),
        );
        const gate = new PozvonLaneGate({
            acquire,
        } as unknown as QueueLaneService);
        await expect(
            gate.run(makeJob(), () => Promise.reject(new Error('boom'))),
        ).rejects.toThrow('boom');
        expect(release).toHaveBeenCalled();
    });
});
