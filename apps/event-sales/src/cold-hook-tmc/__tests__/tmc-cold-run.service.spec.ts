import { PBXService } from '@/modules/pbx/pbx.service';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartService } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import {
    EnumColdCallEntityType,
    EnumColdCallForce,
    EnumColdCallIsTmc,
} from '../../cold-hook-v2/dto/cold.dto';
import { IColdCallData } from '../../cold-hook-v2/type/cold-hook-silence.interface';
import { UserNameResolver } from '../../shared/lead-request/user-name.resolver';
import { InMemoryLaunchRegistry } from '../../shared/xo-dispatch/launch/__tests__/in-memory-launch-registry';
import { XoLaunchRegistryService } from '../../shared/xo-dispatch/launch/xo-launch-registry.service';
import { TmcColdRunService } from '../services/tmc-cold-run.service';
import { fakeBitrix, Journal, TmcWorld } from './fixtures/fake-bitrix';
import { fakePortal } from './fixtures/fake-portal';

const DOMAIN = 'd.b24.ru';

const world = (over: Partial<TmcWorld> = {}): TmcWorld => ({
    companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
    tasks: [],
    contacts: [91],
    ...over,
    deals: (over.deals ?? []).map(deal => ({
        COMPANY_ID: '7',
        ASSIGNED_BY_ID: '448',
        ...deal,
    })),
});

const hook = (over: Partial<IColdCallData> = {}): IColdCallData => ({
    entityType: EnumColdCallEntityType.COMPANY,
    entityId: '7',
    responsible: '447',
    created: '447',
    deadline: '12.01.2027 11:00:00',
    name: 'Обзвон',
    isTmc: EnumColdCallIsTmc.Y,
    ...over,
});

const setup = (
    data: TmcWorld,
    options: { withTmc?: boolean; failOn?: string } = {},
) => {
    const { bitrix, journal } = fakeBitrix(data, options.failOn);
    const PortalModel = fakePortal({ withTmc: options.withTmc });
    const empty = { resolveInfo: () => Promise.resolve(null) };
    const launches = new InMemoryLaunchRegistry();
    const service = new TmcColdRunService(
        {
            init: () => Promise.resolve({ bitrix, PortalModel }),
        } as unknown as PBXService,
        empty as unknown as PbxPresentationSmartService,
        empty as unknown as PbxZprSmartService,
        {
            resolve: () => Promise.resolve({ 447: 'Анна', 448: 'Иван Петров' }),
        } as unknown as UserNameResolver,
        {
            resolve: () => Promise.resolve({}),
        } as unknown as PortalAppSettingsService,
        launches as unknown as XoLaunchRegistryService,
    );
    return { service, journal, launches };
};

const of = (journal: Journal, name: string) =>
    journal.filter(([command]) => command === name);
const fieldsOf = (entry: unknown[]) =>
    entry[entry.length - 1] as Record<string, unknown>;
const SENT = 'UF_CRM_OP_TMC_XO_SENT_AT';
const marks = (journal: Journal) =>
    [...of(journal, 'company.update'), ...of(journal, 'deal.update')].filter(
        entry => SENT in fieldsOf(entry),
    );
const comments = (journal: Journal) =>
    JSON.stringify(of(journal, 'timeline.add'));

describe('окно обзвона ТМЦ', () => {
    it('клиент свободен: одна сделка ТМЦ, задача и показатели к ней', async () => {
        const { service, journal } = setup(world());

        await service.run(DOMAIN, { h1: hook() });

        const created = of(journal, 'deal.set');
        expect(created).toHaveLength(1);
        expect(fieldsOf(created[0])).toMatchObject({
            TITLE: 'ООО Ромашка',
            CATEGORY_ID: '103',
            STAGE_ID: 'C103:NEW',
            ASSIGNED_BY_ID: '447',
            COMPANY_ID: '7',
            CONTACT_IDS: [91],
            UF_CRM_MANAGER_TMC: '447',
        });
        const ref = `D_$result[${String(created[0][1])}]`;
        expect(fieldsOf(of(journal, 'task.add')[0])).toMatchObject({
            RESPONSIBLE_ID: 447,
            UF_CRM_TASK: ['CO_7', ref],
        });
        expect(JSON.stringify(of(journal, 'listItem.add'))).toContain(ref);
        expect(marks(journal)).toHaveLength(1);
    });

    it('поля обзвона отдела продаж не пишутся ни в компанию, ни в сделку', async () => {
        const { service, journal } = setup(world());

        await service.run(DOMAIN, { h1: hook() });

        const written = JSON.stringify([
            ...of(journal, 'company.update'),
            ...of(journal, 'deal.set'),
        ]);
        expect(written).toContain('UF_CRM_CALL_NEXT_DATE');
        expect(written).not.toContain('UF_CRM_XO_');
        expect(written).not.toContain('UF_CRM_MANAGER_OP');
    });

    it('открыта «ОП Основная»: ничего не меняется даже при force=Y, причина в карточке', async () => {
        const { service, journal } = setup(
            world({
                deals: [{ ID: '500', CATEGORY_ID: '17', STAGE_ID: 'C17:WARM' }],
            }),
        );

        await service.run(DOMAIN, { h1: hook({ force: EnumColdCallForce.Y }) });

        for (const name of ['deal.set', 'deal.update', 'task.add']) {
            expect(of(journal, name)).toHaveLength(0);
        }
        expect(comments(journal)).toContain('Холодный обзвон ТМЦ не поставлен');
        expect(marks(journal)).toHaveLength(1);
    });

    it('старая сделка ТМЦ в «Создан» закрывается с задачей, ставится новая', async () => {
        const { service, journal } = setup(
            world({
                deals: [
                    {
                        ID: '600',
                        CATEGORY_ID: '103',
                        STAGE_ID: 'C103:NEW',
                        ASSIGNED_BY_ID: '447',
                    },
                ],
                tasks: [{ id: '31', ufCrmTask: ['D_600'] }],
            }),
        );

        await service.run(DOMAIN, { h1: hook() });

        const [closed] = of(journal, 'deal.update');
        expect(closed[2]).toBe(600);
        expect(fieldsOf(closed)).toMatchObject({ STAGE_ID: 'C103:APOLOGY' });
        expect(of(journal, 'task.complete')).toHaveLength(1);
        expect(of(journal, 'deal.set')).toHaveLength(1);
    });

    it('воронки ТМЦ нет: обзвон не становится обычным', async () => {
        const { service, journal } = setup(world(), { withTmc: false });

        await service.run(DOMAIN, { h1: hook() });

        expect(of(journal, 'deal.set')).toHaveLength(0);
        expect(comments(journal)).toContain('не настроена воронка ТМЦ');
    });

    it('данных нет ни в адресе, ни в карточке: пояснение и отметка, работы нет', async () => {
        const { service, journal } = setup(world());

        await service.run(DOMAIN, {
            h1: hook({ responsible: undefined, deadline: undefined }),
        });

        expect(of(journal, 'deal.set')).toHaveLength(0);
        expect(comments(journal)).toContain('op_tmc_xo_responsible');
        expect(marks(journal)).toHaveLength(1);
    });

    it('запись сорвалась: отметки «завершён» нет, запуск больше не ждёт очереди', async () => {
        const { service, launches } = setup(world(), {
            failOn: 'new_tmc_deal',
        });
        const markDone = jest.spyOn(launches, 'markDone');
        const clearPending = jest.spyOn(launches, 'clearPending');
        const launch = { id: 'a', acceptedAt: 1 };

        await expect(
            service.run(DOMAIN, { h1: hook({ launch }) }),
        ).rejects.toThrow();

        expect(markDone).not.toHaveBeenCalled();
        expect(clearPending).toHaveBeenCalledTimes(1);
    });

    it('повтор, принятый до завершения предыдущего запуска, работу не дублирует', async () => {
        const { service, journal } = setup(world());
        await service.run(DOMAIN, {
            h1: hook({ launch: { id: 'a', acceptedAt: 1 } }),
        });

        await service.run(DOMAIN, {
            h2: hook({ launch: { id: 'b', acceptedAt: 2 } }),
        });

        expect(of(journal, 'deal.set')).toHaveLength(1);
        expect(comments(journal)).toContain('Повторный запуск');
    });
});
