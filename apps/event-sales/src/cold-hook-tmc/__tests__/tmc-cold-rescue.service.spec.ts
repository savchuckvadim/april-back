import dayjs from 'dayjs';
import { PBXService } from '@/modules/pbx/pbx.service';
import { RedisService } from '@lib/core/redis/redis.service';
import { XoLaunchRegistryService } from '../../shared/xo-dispatch/launch/xo-launch-registry.service';
import {
    TmcColdRescueOptions,
    TmcColdRescueService,
} from '../rescue/tmc-cold-rescue.service';
import { TmcColdIntakeService } from '../services/tmc-cold-intake.service';
import { fakePortal } from './fixtures/fake-portal';

const DOMAIN = 'd.b24.ru';
const QUEUED = 'UF_CRM_OP_TMC_XO_QUEUED_AT';
const SENT = 'UF_CRM_OP_TMC_XO_SENT_AT';

const ago = (hours: number) =>
    dayjs().subtract(hours, 'hour').toDate().toISOString();

const OPTIONS: TmcColdRescueOptions = {
    dryRun: false,
    resendAfterMinutes: 30,
    markerMaxAgeHours: 72,
    markerSince: '',
    maxPerRun: 20,
    maxAttempts: 2,
};

const setup = (input: {
    companies?: Record<string, unknown>[];
    deals?: Record<string, unknown>[];
    waiting?: Set<string> | null;
    withTmcFields?: boolean;
}) => {
    const memory = new Map<string, string>();
    const incr = (key: string) =>
        memory.set(key, String(Number(memory.get(key) ?? 0) + 1));
    const chain = {
        incr: (key: string) => (incr(key), chain),
        expire: () => chain,
        exec: () => Promise.resolve([]),
    };
    const client = {
        get: (key: string) => Promise.resolve(memory.get(key) ?? null),
        set: (key: string, value: string) => {
            if (memory.has(key)) return Promise.resolve(null);
            memory.set(key, value);
            return Promise.resolve('OK');
        },
        multi: () => chain,
    };
    const all = jest.fn(() => Promise.resolve(input.companies ?? []));
    const bitrix = {
        company: { all },
        deal: { all: () => Promise.resolve(input.deals ?? []) },
    };
    const accept = jest.fn().mockResolvedValue('launch');
    const service = new TmcColdRescueService(
        {
            init: () =>
                Promise.resolve({
                    bitrix,
                    PortalModel: fakePortal({
                        withTmcFields: input.withTmcFields,
                    }),
                }),
        } as unknown as PBXService,
        { getClient: () => client } as unknown as RedisService,
        {
            pending: () =>
                Promise.resolve(
                    input.waiting === undefined ? new Set() : input.waiting,
                ),
        } as unknown as XoLaunchRegistryService,
        { accept } as unknown as TmcColdIntakeService,
    );
    return { service, accept, all };
};

describe('подстраховка обзвона ТМЦ', () => {
    it('потерянные запуски компании и сделки проходят приём ещё раз', async () => {
        const { service, accept } = setup({
            companies: [{ ID: '7', [QUEUED]: ago(2) }],
            deals: [{ ID: '600', [QUEUED]: ago(2), [SENT]: ago(50) }],
        });

        const run = await service.runForDomain(DOMAIN, OPTIONS);

        expect(run.resent).toBe(2);
        expect(accept).toHaveBeenCalledWith(DOMAIN, {
            entityType: 'company',
            entityId: '7',
        });
        expect(accept).toHaveBeenCalledWith(DOMAIN, {
            entityType: 'deal',
            entityId: '600',
        });
    });

    it.each([
        ['отработавший', { [QUEUED]: ago(2), [SENT]: ago(1) }],
        ['только что поставленный', { [QUEUED]: ago(0.1) }],
        ['слишком давний', { [QUEUED]: ago(100) }],
    ])('%s запуск не досылается', async (_name, row) => {
        const { service, accept } = setup({ companies: [{ ID: '7', ...row }] });
        await service.runForDomain(DOMAIN, OPTIONS);
        expect(accept).not.toHaveBeenCalled();
    });

    it.each([
        ['запуск стоит в очереди', new Set(['company:7'])],
        ['реестр не ответил', null],
    ])('%s — не досылаем', async (_name, waiting) => {
        const { service, accept } = setup({
            companies: [{ ID: '7', [QUEUED]: ago(2) }],
            waiting,
        });
        await service.runForDomain(DOMAIN, OPTIONS);
        expect(accept).not.toHaveBeenCalled();
    });

    it('холостой ход: находит, но не ставит и попытку не тратит', async () => {
        const { service, accept } = setup({
            companies: [{ ID: '7', [QUEUED]: ago(2) }],
        });
        const dry = { ...OPTIONS, dryRun: true };
        for (let i = 0; i < 3; i += 1) {
            expect((await service.runForDomain(DOMAIN, dry)).resent).toBe(1);
        }
        expect(accept).not.toHaveBeenCalled();
    });

    it('один запуск досылается не больше разрешённого', async () => {
        const { service, accept } = setup({
            companies: [{ ID: '7', [QUEUED]: ago(2) }],
        });
        for (let i = 0; i < 4; i += 1) {
            await service.runForDomain(DOMAIN, OPTIONS);
        }
        expect(accept).toHaveBeenCalledTimes(2);
    });

    it('лимит за прогон общий на компании и сделки', async () => {
        const { service, accept } = setup({
            companies: [{ ID: '7', [QUEUED]: ago(2) }],
            deals: [{ ID: '600', [QUEUED]: ago(2) }],
        });
        await service.runForDomain(DOMAIN, { ...OPTIONS, maxPerRun: 1 });
        expect(accept).toHaveBeenCalledTimes(1);
    });

    it('полей нет: портал не читается', async () => {
        const { service, all } = setup({ withTmcFields: false });
        await service.runForDomain(DOMAIN, OPTIONS);
        expect(all).not.toHaveBeenCalled();
    });
});
