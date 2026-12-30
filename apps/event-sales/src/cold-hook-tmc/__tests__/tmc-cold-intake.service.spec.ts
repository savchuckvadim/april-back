import { Queue } from 'bull';
import {
    EventSilentJobManagerHandler,
    EventSilentJobManagerService,
} from '@lib/core/event-silence';
import { JobNames } from '@lib/queue';
import { EnumColdCallEntityType } from '../../cold-hook-v2/dto/cold.dto';
import { IColdCallData } from '../../cold-hook-v2/type/cold-hook-silence.interface';
import { XoLaunchRegistryService } from '../../shared/xo-dispatch/launch/xo-launch-registry.service';
import { TMC_COLD_JOB } from '../cold-hook-tmc.const';
import {
    TmcColdIntakeService,
    TmcColdWindowJob,
} from '../services/tmc-cold-intake.service';

const DOMAIN = 'd.b24.ru';
const DTO = {
    entityType: EnumColdCallEntityType.COMPANY,
    entityId: '7',
} as const;

const setup = () => {
    const handle = jest.fn().mockResolvedValue(undefined);
    const markPending = jest.fn().mockResolvedValue(undefined);
    const add = jest.fn().mockResolvedValue(undefined);
    const service = new TmcColdIntakeService(
        { handle } as unknown as EventSilentJobManagerService,
        { markPending } as unknown as XoLaunchRegistryService,
        { add } as unknown as Queue<TmcColdWindowJob>,
    );
    return { service, handle, markPending, add };
};

describe('приём обзвона ТМЦ', () => {
    it('запуск ложится в своё окно и отмечается под именем ТМЦ', async () => {
        const { service, handle, markPending } = setup();
        const id = await service.accept(DOMAIN, DTO);
        expect(handle).toHaveBeenCalledWith(
            expect.objectContaining({ jobName: JobNames.EVENT_COLD_CALL_TMC }),
        );
        expect(markPending).toHaveBeenCalledWith(
            `tmc:${DOMAIN}`,
            'company:7',
            expect.objectContaining({ id }),
        );
    });

    it('в окно не попал: отметки нет, подстраховка сможет дослать', async () => {
        const { service, handle, markPending } = setup();
        handle.mockRejectedValue(new Error('Redis'));
        await expect(service.accept(DOMAIN, DTO)).rejects.toThrow('Redis');
        expect(markPending).not.toHaveBeenCalled();
    });

    it('окно закрылось — уходит в очередь', async () => {
        const { service, add } = setup();
        await service.onWindow({
            collected: { h1: { entityId: '7' } },
            payload: { domain: DOMAIN },
        } as unknown as EventSilentJobManagerHandler<IColdCallData>);
        expect(add).toHaveBeenCalledWith(
            TMC_COLD_JOB,
            { domain: DOMAIN, collected: { h1: { entityId: '7' } } },
            expect.anything(),
        );
    });
});
