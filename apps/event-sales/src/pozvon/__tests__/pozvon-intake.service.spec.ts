import { Logger } from '@nestjs/common';
import { Queue } from 'bull';
import { EventSilentJobManagerService } from '@lib/core/event-silence';
import { JobNames } from '@lib/queue';
import { POZVON_JOBS } from '../pozvon.const';
import {
    PozvonEntityWindowJob,
    PozvonIntakeService,
} from '../services/pozvon-intake.service';
import { PozvonLaunchRegistry } from '../services/pozvon-launch.registry';

/** Приём запуска: окно тишины своего канала, затем отметка «принято». */
const make = (
    handle: (item: unknown) => Promise<void> = () => Promise.resolve(),
) => {
    const order: string[] = [];
    const silentHandle = jest.fn((item: unknown) => {
        order.push('окно');
        return handle(item);
    });
    const silent = {
        handle: silentHandle,
    } as unknown as EventSilentJobManagerService;
    const markPending = jest.fn(() => {
        order.push('принято');
        return Promise.resolve();
    });
    const registry = { markPending } as unknown as PozvonLaunchRegistry;
    const add = jest.fn(() => Promise.resolve({}));
    const queue = { add } as unknown as Queue<PozvonEntityWindowJob>;
    return {
        intake: new PozvonIntakeService(silent, registry, queue),
        silentHandle,
        markPending,
        add,
        order,
    };
};

describe('PozvonIntakeService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('кладёт запуск в своё окно тишины портала и только потом помечает «принято»', async () => {
        const { intake, silentHandle, markPending, order } = make();
        const launch = await intake.accept(
            'gsr.bitrix24.ru',
            { companyId: 77 },
            'hook',
        );
        expect(silentHandle).toHaveBeenCalledWith(
            expect.objectContaining({
                keyPrefix: 'POZVON_entity_gsr_bitrix24_ru',
                jobName: JobNames.EVENT_POZVON_ENTITY,
                domain: 'gsr.bitrix24.ru',
            }),
        );
        expect(markPending).toHaveBeenCalledWith(
            'gsr.bitrix24.ru',
            { companyId: 77 },
            launch.launchId,
        );
        expect(order).toEqual(['окно', 'принято']);
    });

    it('окно не принялось — «принято» не ставится, ошибка наружу', async () => {
        const { intake, markPending } = make(() =>
            Promise.reject(new Error('redis')),
        );
        await expect(
            intake.accept('d', { companyId: 1 }, 'hook'),
        ).rejects.toThrow('redis');
        expect(markPending).not.toHaveBeenCalled();
    });

    it('закрытое окно уходит одним заданием в очередь окон прозвона', async () => {
        const { intake, add } = make();
        await intake.onWindow({
            collected: {
                a: {
                    target: { companyId: 1 },
                    launchId: 'a',
                    source: 'hook',
                    acceptedAt: 0,
                },
                b: {
                    target: { dealId: 2 },
                    launchId: 'b',
                    source: 'rescue',
                    acceptedAt: 0,
                },
            },
            payload: { domain: 'gsr.bitrix24.ru' },
        });
        expect(add).toHaveBeenCalledWith(
            POZVON_JOBS.entityWindow,
            expect.objectContaining({
                domain: 'gsr.bitrix24.ru',
                launches: [
                    expect.objectContaining({ launchId: 'a' }),
                    expect.objectContaining({ launchId: 'b' }),
                ],
            }),
            expect.anything(),
        );
    });
});
