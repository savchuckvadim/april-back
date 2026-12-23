import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PozvonEntityProcessor } from '../queue/pozvon-entity.processor';
import { PozvonLaneGate } from '../queue/pozvon-lane.gate';
import { PozvonEntityWindowJob } from '../services/pozvon-intake.service';
import { PozvonLaunchRegistry } from '../services/pozvon-launch.registry';
import { PozvonRunService } from '../services/pozvon-run.service';

/** Окно: повторы схлопнуты, прогон со стиранием меток, «принято» снято всегда. */
const job = {
    id: 5,
    data: {
        domain: 'gsr.bitrix24.ru',
        launches: [
            {
                target: { companyId: 1 },
                launchId: 'a',
                source: 'hook',
                acceptedAt: 0,
            },
            {
                target: { companyId: 1 },
                launchId: 'b',
                source: 'hook',
                acceptedAt: 0,
            },
            {
                target: { dealId: 9 },
                launchId: 'c',
                source: 'rescue',
                acceptedAt: 0,
            },
        ],
    },
} as unknown as Job<PozvonEntityWindowJob>;

const make = (run: jest.Mock) => {
    const gate = {
        run: jest.fn((_job: unknown, work: () => Promise<void>) => work()),
    };
    const clear = jest.fn(() => Promise.resolve());
    const processor = new PozvonEntityProcessor(
        gate as unknown as PozvonLaneGate,
        { run } as unknown as PozvonRunService,
        { clear } as unknown as PozvonLaunchRegistry,
    );
    return { processor, gate, clear };
};

const plan = { toSend: 0, toRestart: 2, skipped: 0 };

describe('PozvonEntityProcessor', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('прогон по уникальным целям под кассой, со стиранием меток', async () => {
        const run = jest.fn(() =>
            Promise.resolve({ plan, settled: [], failed: [] }),
        );
        const { processor, gate, clear } = make(run);
        await processor.handle(job);
        expect(gate.run).toHaveBeenCalled();
        expect(run).toHaveBeenCalledWith(
            'gsr.bitrix24.ru',
            [{ companyId: 1 }, { dealId: 9 }],
            expect.objectContaining({ clearMarkers: true }),
        );
        expect(clear).toHaveBeenCalledWith('gsr.bitrix24.ru', [
            { companyId: 1 },
            { dealId: 9 },
        ]);
    });

    it('прогон упал — «принято» всё равно снято: упавших дошлёт подстраховка', async () => {
        const run = jest.fn(() => Promise.reject(new Error('Bitrix down')));
        const { processor, clear } = make(run);
        await expect(processor.handle(job)).rejects.toThrow('Bitrix down');
        expect(clear).toHaveBeenCalled();
    });
});
