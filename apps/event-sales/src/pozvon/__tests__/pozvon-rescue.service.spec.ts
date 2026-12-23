import { Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import { PBXService } from '@/modules/pbx';
import { RedisService } from '@lib/core/redis/redis.service';
import { PozvonRescueService } from '../rescue/pozvon-rescue.service';
import { PozvonIntakeService } from '../services/pozvon-intake.service';
import { PozvonLaunchRegistry } from '../services/pozvon-launch.registry';

/**
 * Подстраховка прозвона по порталу: досылает висящие метки тем же путём,
 * что вебхук, — но каждую метку не больше одного раза, а о старых и
 * повторно висящих тревожит один раз.
 */

const QUEUED = 'UF_CRM_POZVON_Q';
const at = (minutesAgo: number) =>
    dayjs().subtract(minutesAgo, 'minute').format();

const make = (
    companies: Array<{ ID: number; mark: string }>,
    pending: Set<string> | null = new Set(),
) => {
    const store = new Map<string, string>();
    const client = {
        exists: jest.fn((key: string) =>
            Promise.resolve(store.has(key) ? 1 : 0),
        ),
        set: jest.fn((key: string, value: string, ...args: unknown[]) => {
            if (args.includes('NX') && store.has(key))
                return Promise.resolve(null);
            store.set(key, value);
            return Promise.resolve('OK');
        }),
    };
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix: {
                    company: {
                        all: jest.fn(() =>
                            Promise.resolve(
                                companies.map(row => ({
                                    ID: row.ID,
                                    [QUEUED]: row.mark,
                                })),
                            ),
                        ),
                    },
                    deal: { all: jest.fn(() => Promise.resolve([])) },
                },
                PortalModel: {
                    getTimezone: () => 'Europe/Moscow',
                    getEntityFieldByCode: (_entity: string, code: string) =>
                        code === 'op_pozvon_queued_at'
                            ? { bitrixId: 'POZVON_Q' }
                            : undefined,
                },
            }),
        ),
    } as unknown as PBXService;
    const accept = jest.fn(() => Promise.resolve({}));
    const service = new PozvonRescueService(
        pbx,
        { getClient: () => client } as unknown as RedisService,
        {
            pending: jest.fn(() => Promise.resolve(pending)),
        } as unknown as PozvonLaunchRegistry,
        { accept } as unknown as PozvonIntakeService,
    );
    return { service, accept };
};

describe('PozvonRescueService', () => {
    let alerts: string[];

    beforeEach(() => {
        alerts = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            (message: unknown, meta?: unknown) => {
                if ((meta as { telegram?: boolean } | undefined)?.telegram)
                    alerts.push(String(message));
            },
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('висящую метку досылает как повтор подстраховки, свежую — нет', async () => {
        const { service, accept } = make([
            { ID: 1, mark: at(30) },
            { ID: 2, mark: at(5) },
        ]);
        const run = await service.runForDomain('gsr.bitrix24.ru');
        expect(accept).toHaveBeenCalledTimes(1);
        expect(accept).toHaveBeenCalledWith(
            'gsr.bitrix24.ru',
            { companyId: 1 },
            'rescue',
        );
        expect(run.byReason).toEqual({ stuck: 1, fresh: 1 });
    });

    it('одну метку досылает не больше раза; висит дальше — одна тревога', async () => {
        const { service, accept } = make([{ ID: 1, mark: at(30) }]);
        await service.runForDomain('gsr.bitrix24.ru');
        await service.runForDomain('gsr.bitrix24.ru');
        await service.runForDomain('gsr.bitrix24.ru');
        expect(accept).toHaveBeenCalledTimes(1);
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toContain('company:1');
    });

    it('запуск ждёт очереди — не досылает', async () => {
        const { service, accept } = make(
            [{ ID: 1, mark: at(30) }],
            new Set(['company:1']),
        );
        await service.runForDomain('gsr.bitrix24.ru');
        expect(accept).not.toHaveBeenCalled();
    });

    it('список «принято» не прочитан — не досылает ничего', async () => {
        const { service, accept } = make([{ ID: 1, mark: at(30) }], null);
        const run = await service.runForDomain('gsr.bitrix24.ru');
        expect(accept).not.toHaveBeenCalled();
        expect(run.warnings.join(' ')).toContain('не прочитан');
    });

    it('метка старше трёх суток — не досылает, тревожит один раз', async () => {
        const { service, accept } = make([{ ID: 3, mark: at(80 * 60) }]);
        await service.runForDomain('gsr.bitrix24.ru');
        await service.runForDomain('gsr.bitrix24.ru');
        expect(accept).not.toHaveBeenCalled();
        expect(alerts).toHaveLength(1);
    });
});
