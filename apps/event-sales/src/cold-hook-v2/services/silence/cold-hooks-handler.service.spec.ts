import { PBXService } from '@/modules/pbx/pbx.service';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartService } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { UserNameResolver } from '../../../shared/lead-request/user-name.resolver';
import { ActiveStaffService } from '../../../shared/active-staff/active-staff.service';
import {
    PortalAppSettingsService,
    XO_START_BASE_DEAL_TITLE_MODE,
} from '@lib/portal-lib/store/app-settings';
import {
    EnumColdCallEntityType,
    EnumColdCallForce,
    EnumColdCallIsTmc,
    EnumColdCallSkipBusy,
} from '../../dto/cold.dto';
import { IColdCallData } from '../../type/cold-hook-silence.interface';
import { ColdHooksHandlerV2Service } from './cold-hooks-handler.service';
import { InMemoryLaunchRegistry } from '../../../shared/xo-dispatch/launch/__tests__/in-memory-launch-registry';
import { XoLaunchRegistryService } from '../../../shared/xo-dispatch/launch/xo-launch-registry.service';
import { XO_LAUNCH_REPEAT_NOTE } from '../../../shared/xo-dispatch/launch/xo-launch.rule';

/**
 * Сквозной прогон обработчика v2 на фейках (шаг 8 плана): цель → связи →
 * решение → закрытие → таймлайн/push → создание. Фейк Bitrix отвечает на
 * batch-команды по их виду и фильтру и ведёт журнал всего, что ему послали.
 */
type Row = Record<string, unknown>;

const stage = (code: string, bitrixId: string) => ({ code, bitrixId });
const CATEGORIES = [
    {
        bitrixId: '17',
        code: 'sales_base',
        title: 'ОП',
        stages: [
            stage('sales_cold', 'PREPARATION'),
            stage('sales_warm', 'WARM'),
            stage('sales_success', 'WON'),
            stage('sales_double', 'APOLOGY'),
        ],
    },
    {
        bitrixId: '48',
        code: 'sales_presentation',
        title: 'Презентации',
        stages: [
            stage('spres_plan', 'PLAN'),
            stage('spres_noresult', 'NORESULT'),
        ],
    },
    {
        bitrixId: '32',
        code: 'sales_xo',
        title: 'ХО',
        stages: [
            stage('cold_plan', 'PLAN'),
            stage('cold_noresult', 'NORESULT'),
        ],
    },
];

const FIELDS: Record<string, string> = {
    to_base_sales: 'TO_BASE_SALES',
    to_xo_sales: 'TO_XO_SALES',
    to_presentation_sales: 'TO_PRESENTATION_SALES',
    to_base_tmc: 'TO_BASE_TMC',
    deal_from_lead_id: 'DEAL_FROM_LEAD_ID',
    call_next_date: 'CALL_NEXT_DATE',
    xo_date: 'XO_DATE',
    op_xo_revive_sent_at: 'OP_XO_REVIVE_SENT_AT',
    op_xo_is_force: 'OP_XO_IS_FORCE',
    op_xo_busy_mode: 'OP_XO_BUSY_MODE',
    xo_responsible: 'XO_RESPONSIBLE',
    xo_created: 'XO_CREATED',
    xo_name: 'XO_NAME',
    // Ось заявки: адресный ХО принимает ждущую заявку.
    op_lead_assigned_at: 'OP_LEAD_ASSIGNED_AT',
    op_lead_accepted_by: 'OP_LEAD_ACCEPTED_BY',
    op_lead_firstprepare_history: 'OP_LEAD_FIRSTPREPARE_HISTORY',
    // «Менеджер по продажам Гарант» идёт за ответственным ХО.
    manager_op: 'MANAGER_OP',
};

const list = (type: string) => ({
    group: 'sales',
    type,
    bitrixId: type === 'kpi' ? '10' : '20',
    title: type,
    name: type,
    bitrixfields: [
        {
            type: 'crm',
            code: `sales_${type}_crm`,
            name: 'CRM',
            title: 'CRM',
            bitrixId: 'PROPERTY_CRM',
            bitrixCamelId: 'PROPERTY_CRM',
            items: [],
        },
    ],
});

const PortalModel = {
    getTimezone: () => 'Europe/Moscow',
    getPortal: () => ({ domain: 'd.b24.ru' }),
    getSalesTaskGroupId: () => 41,
    getDealCategoryByCode: (code: string) =>
        CATEGORIES.find(c => c.code === code),
    getDealCategories: () => CATEGORIES,
    getEntityFieldByCode: (_entity: string, code: string) =>
        FIELDS[code] ? { bitrixId: FIELDS[code], items: [] } : undefined,
    // Читатели полей карточки (XoRoutingModel/XoIntentModel) переводят
    // bitrixId в полное имя через портал — как и боевой PortalModel.
    getFieldBitrixId: (field: { bitrixId: string }) =>
        field.bitrixId.startsWith('UF_CRM_')
            ? field.bitrixId
            : `UF_CRM_${field.bitrixId}`,
    getListByCode: (code: string) =>
        list(code === 'sales_kpi' ? 'kpi' : 'history'),
    getLeadStatusIdByCode: (code: string) =>
        code === 'lead_taken_in_work' ? 'PBX_TAKEN_IN_WORK' : undefined,
    getLeadStageCodeByStatusId: (statusId: string) =>
        ({ UC_PRES: 'lead_pres' })[statusId],
};

const PRES_INFO = {
    entityTypeId: 1040,
    ufKeyByCode: {
        PRES_BASE_DEAL: 'ufCrm7BaseDeal',
        PRES_DEAL: 'ufCrm7Deal',
        PRES_COMPANY: 'ufCrm7Company',
        PRES_LEAD: 'ufCrm7Lead',
    },
    stageIdByCode: {
        pres_plan: 'DT1040_9:PLAN',
        pres_noresult: 'DT1040_9:NORESULT',
    },
};
const ZPR_INFO = {
    entityTypeId: 1038,
    ufKeyByCode: {
        ZPR_BASE_DEAL: 'ufCrm8BaseDeal',
        ZPR_COMPANY: 'ufCrm8Company',
        ZPR_LEAD: 'ufCrm8Lead',
    },
    stageIdByCode: { zpr_plan: 'DT1038_9:PLAN', zpr_fail: 'DT1038_9:FAIL' },
};

interface World {
    deals: Row[];
    companies: Row[];
    tasks: Array<{
        id: string;
        ufCrmTask: string[];
        /** Для режима «клиент в работе»: чья задача и как называется. */
        responsibleId?: string;
        title?: string;
    }>;
    items: Record<string, Row[]>;
    /** Лиды клиента (для оси заявки); по умолчанию — нет. */
    leads?: Row[];
    /** Привязки контактов: `deal_500` / `lead_12` / `company_7` → id. */
    contacts?: Record<string, number[]>;
}

const matches = (row: Row, filter: Row): boolean =>
    Object.entries(filter).every(([key, value]) => {
        const field = key.replace(/^=/, '');
        const cell = row[field];
        const raw =
            typeof cell === 'string' || typeof cell === 'number'
                ? String(cell)
                : '';
        const wanted = (Array.isArray(value) ? value : [value]).map(String);
        return wanted.some(w => raw === w || raw === `D_${w}`);
    });

/** Фейк Bitrix: батч-команды копятся, callBatch отвечает по виду и фильтру. */
const makeBitrix = (world: World) => {
    const pending: Array<[string, () => unknown]> = [];
    const journal: Array<[string, ...unknown[]]> = [];
    const rec =
        (name: string, answer: (...args: unknown[]) => unknown) =>
        (key: string, ...args: unknown[]) => {
            journal.push([name, key, ...args]);
            pending.push([key, () => answer(...args)]);
        };
    const callBatchWithConcurrency = jest.fn(() => {
        const result: Row = {};
        for (const [key, answer] of pending) result[key] = answer();
        pending.length = 0;
        return Promise.resolve([{ result }]);
    });
    const contactItems = (entity: string) => (id: unknown) =>
        (world.contacts?.[`${entity}_${String(id)}`] ?? []).map(contactId => ({
            CONTACT_ID: contactId,
        }));
    const bitrix = {
        api: { domain: 'd.b24.ru', callBatchWithConcurrency },
        deal: {
            all: jest.fn((filter: Row) =>
                Promise.resolve(world.deals.filter(d => matches(d, filter))),
            ),
        },
        item: {
            listAll: jest.fn((entityTypeId: string, filter: Row) =>
                Promise.resolve(
                    (world.items[entityTypeId] ?? []).filter(row =>
                        (filter.stageId as string[]).includes(
                            String(row.stageId),
                        ),
                    ),
                ),
            ),
        },
        imNotify: { systemAdd: jest.fn(() => Promise.resolve(1)) },
        lead: {
            getList: jest.fn((filter: Row) =>
                Promise.resolve({
                    result: (world.leads ?? []).filter(row =>
                        (filter.ID as number[])
                            .map(String)
                            .includes(String(row.ID)),
                    ),
                }),
            ),
        },
        batch: {
            lead: {
                update: rec('lead.update', () => ({})),
                getList: rec('lead.getList', filter =>
                    (world.leads ?? [])
                        .filter(row =>
                            ((filter as Row).ID as number[])
                                .map(String)
                                .includes(String(row.ID)),
                        )
                        .map(row => ({
                            ID: row.ID,
                            CONTACT_ID: row.CONTACT_ID,
                        })),
                ),
                contactItemsGet: rec(
                    'lead.contactItemsGet',
                    contactItems('lead'),
                ),
            },
            contact: { update: rec('contact.update', () => ({})) },
            deal: {
                get: rec(
                    'deal.get',
                    id => world.deals.find(d => d.ID === String(id)) ?? null,
                ),
                getList: rec('deal.getList', filter =>
                    world.deals.filter(d => matches(d, filter as Row)),
                ),
                update: rec('deal.update', () => ({})),
                set: rec('deal.set', () => 999),
                contactItemsGet: rec(
                    'deal.contactItemsGet',
                    contactItems('deal'),
                ),
            },
            company: {
                get: rec(
                    'company.get',
                    id =>
                        world.companies.find(c => c.ID === String(id)) ?? null,
                ),
                update: rec('company.update', () => ({})),
                contactItemsGet: rec(
                    'company.contactItemsGet',
                    contactItems('company'),
                ),
            },
            task: {
                getList: rec('task.getList', filter => ({
                    tasks: world.tasks.filter(t =>
                        t.ufCrmTask.includes(
                            String((filter as Row).UF_CRM_TASK?.[0]),
                        ),
                    ),
                })),
                complete: rec('task.complete', () => ({ task: {} })),
                add: rec('task.add', () => ({ task: { id: 1 } })),
            },
            item: { update: rec('item.update', () => ({})) },
            listItem: { add: rec('listItem.add', () => 1) },
            timeline: { addTimelineComment: rec('timeline.add', () => 1) },
        },
    };
    return { bitrix, journal };
};

/** Настройки портала, которые читает обработчик окна. */
type HandlerSettings = {
    xoStartBaseDealTitle: string;
    baseDealTitleAssign?: boolean;
    xoStartBusyDuplicateTask?: string;
    xoStartBusyResetBaseStage?: boolean;
};

/**
 * `settings` — что отдаёт чтение настроек портала; `null` — чтение упало.
 * `launches` — реестр запусков ХО (по умолчанию пустой, в памяти).
 */
const makeHandler = (
    world: World,
    settings: HandlerSettings | null = {
        xoStartBaseDealTitle: XO_START_BASE_DEAL_TITLE_MODE.default,
    },
    launches: InMemoryLaunchRegistry = new InMemoryLaunchRegistry(),
    /** Сотрудники, которые не работают (аккаунт выключен, отдел неработающих). */
    inactiveStaff: number[] = [],
) => {
    const { bitrix, journal } = makeBitrix(world);
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix,
                portal: { domain: 'd.b24.ru' },
                PortalModel,
            }),
        ),
    } as unknown as PBXService;
    const presSmart = {
        resolveInfo: jest.fn(() => Promise.resolve(PRES_INFO)),
    } as unknown as PbxPresentationSmartService;
    const zprSmart = {
        resolveInfo: jest.fn(() => Promise.resolve(ZPR_INFO)),
    } as unknown as PbxZprSmartService;
    const names = {
        resolve: jest.fn(() =>
            Promise.resolve({
                447: 'Вадим Савчук',
                448: 'Иван Петров',
            }),
        ),
    } as unknown as UserNameResolver;
    const appSettings = {
        resolve: jest.fn(() =>
            settings
                ? Promise.resolve(settings)
                : Promise.reject(new Error('redis down')),
        ),
    } as unknown as PortalAppSettingsService;
    const activeStaff = {
        activeUserIds: jest.fn(
            (_domain: string, _bitrix: unknown, ids: number[]) =>
                Promise.resolve(
                    new Set(ids.filter(id => !inactiveStaff.includes(id))),
                ),
        ),
    } as unknown as ActiveStaffService;
    const handler = new ColdHooksHandlerV2Service(
        pbx,
        presSmart,
        zprSmart,
        names,
        appSettings,
        launches as unknown as XoLaunchRegistryService,
        activeStaff,
    );
    return { handler, journal, bitrix, launches };
};

const hook = (
    entityType: EnumColdCallEntityType,
    entityId: string,
    force: EnumColdCallForce,
): IColdCallData => ({
    entityType,
    entityId,
    responsible: '447',
    created: '1',
    deadline: '05.09.2026 11:00:00',
    name: 'ООО Ромашка',
    isTmc: EnumColdCallIsTmc.N,
    force,
});

const of = (journal: Array<[string, ...unknown[]]>, name: string) =>
    journal.filter(([n]) => n === name);

describe('ColdHooksHandlerV2Service — компания, force=Y, клиент у другого сотрудника', () => {
    const world: World = {
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [
            {
                ID: '500',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '448',
            },
            {
                ID: '510',
                CATEGORY_ID: '48',
                STAGE_ID: 'C48:PLAN',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '448',
                UF_CRM_TO_BASE_SALES: '500',
            },
            {
                ID: '490',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WON',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '448',
            },
        ],
        tasks: [{ id: '31', ufCrmTask: ['CO_7', 'D_510'] }],
        items: {
            '1040': [{ id: 11, stageId: 'DT1040_9:PLAN', ufCrm7BaseDeal: 500 }],
            '1038': [
                { id: 21, stageId: 'DT1038_9:PLAN', ufCrm8Company: 'CO_7' },
            ],
        },
        // Контакт 91 — и у сделки, и у компании: обновится один раз.
        contacts: { deal_500: [91], company_7: [91, 92] },
    };

    it('закрывает чужую работу, кроме свежей основной, и создаёт холодную на responsible', async () => {
        const { handler, journal } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.Y),
        });

        // Закрытие: презентационная сделка → NORESULT с обнулением дат, основная 500 сохранена.
        expect(of(journal, 'deal.update').map(([, key]) => key)).toEqual(
            expect.arrayContaining([
                'xo2_close_deal_h1_510',
                'update_base_deal_500',
            ]),
        );
        expect(journal).toContainEqual([
            'deal.update',
            'xo2_close_deal_h1_510',
            510,
            {
                STAGE_ID: 'C48:NORESULT',
                UF_CRM_CALL_NEXT_DATE: '',
                UF_CRM_XO_DATE: '',
                // Поле есть в слепке — закрытие обнуляет и название события.
                UF_CRM_XO_NAME: '',
            },
        ]);
        expect(of(journal, 'task.complete').map(([, , id]) => id)).toEqual([
            31,
        ]);
        expect(of(journal, 'item.update').map(([, key]) => key)).toEqual([
            'xo2_close_pres_h1_11',
            'xo2_close_zpr_h1_21',
        ]);

        // Создание: владелец-компания, основная переназначена, ХО со ссылкой, задача, KPI.
        expect(of(journal, 'company.update')[0][1]).toBe(
            'xo_hook_update_event_entity_company_7',
        );
        expect(journal).toContainEqual([
            'deal.update',
            'update_base_deal_500',
            500,
            expect.objectContaining({
                ASSIGNED_BY_ID: '447',
                COMPANY_ID: '7',
                STAGE_ID: 'C17:PREPARATION',
            }),
        ]);
        expect(journal).toContainEqual([
            'deal.set',
            'new_cold_deal_7',
            expect.objectContaining({
                COMPANY_ID: '7',
                UF_CRM_TO_BASE_SALES: '500',
            }),
        ]);
        expect(of(journal, 'task.add')).toHaveLength(1);
        expect(of(journal, 'listItem.add')).toHaveLength(2);
    });

    it('адресный ХО: компания и контакты сделки и компании — новому ответственному', async () => {
        const { handler, journal } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.Y),
        });

        const [, , , companyFields] = of(journal, 'company.update')[0];
        expect(companyFields).toMatchObject({
            ASSIGNED_BY_ID: '447',
            UF_CRM_MANAGER_OP: '447',
        });
        const baseFields = of(journal, 'deal.update').find(
            ([, key]) => key === 'update_base_deal_500',
        )?.[3];
        expect(baseFields).toMatchObject({ UF_CRM_MANAGER_OP: 447 });
        // Контакты читаются у сохранённой основной и у компании.
        expect(
            of(journal, 'deal.contactItemsGet').map(([, , id]) => id),
        ).toEqual([500]);
        expect(
            of(journal, 'company.contactItemsGet').map(([, , id]) => id),
        ).toEqual([7]);
        expect(of(journal, 'contact.update')).toEqual([
            [
                'contact.update',
                'xo2_h1_contact_91',
                91,
                { ASSIGNED_BY_ID: '447' },
            ],
            [
                'contact.update',
                'xo2_h1_contact_92',
                92,
                { ASSIGNED_BY_ID: '447' },
            ],
        ]);
    });

    it('таймлайн: итог во входные сущности, «забрали» — владельцу основной; push ему же', async () => {
        const { handler, journal, bitrix } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.Y),
        });
        const timeline = of(journal, 'timeline.add').map(([, key, data]) => [
            key,
            (data as Row).COMMENT,
        ]);
        // Сделка 500 — и сохранённая основная (итог), и чужая (забрали): два
        // разных ключа, обе записи доезжают.
        expect(timeline.map(([key]) => key)).toEqual([
            'xo2_tl_h1_0_company_7',
            'xo2_tl_h1_1_deal_500',
            'xo2_tl_h1_2_deal_500',
        ]);
        expect(String(timeline[0][1])).toContain(
            '<b>Холодный старт</b> — ответственный: Вадим Савчук.',
        );
        expect(String(timeline[2][1])).toContain(
            '<b>Вашу компанию забрали в работу</b>: Вадим Савчук',
        );
        expect(bitrix.imNotify.systemAdd).toHaveBeenCalledWith(
            expect.objectContaining({
                USER_ID: 448,
                TAG: 'xo2_cold_start_co_7_448',
                MESSAGE: expect.stringContaining(
                    '[B]У вас забрали компанию в работу[/B]',
                ) as string,
            }),
        );
    });
});

describe('ColdHooksHandlerV2Service — сделка без компании', () => {
    const foreignWorld: World = {
        companies: [],
        deals: [
            {
                ID: '600',
                CATEGORY_ID: '48',
                STAGE_ID: 'C48:PLAN',
                COMPANY_ID: '',
                ASSIGNED_BY_ID: '447',
                LEAD_ID: '12',
                UF_CRM_TO_BASE_SALES: 'D_77',
            },
            {
                ID: '77',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '',
                ASSIGNED_BY_ID: '448',
                LEAD_ID: '12',
            },
        ],
        tasks: [
            { id: '41', ufCrmTask: ['D_600'] },
            { id: '42', ufCrmTask: ['D_77'] },
        ],
        items: {
            '1040': [{ id: 11, stageId: 'DT1040_9:PLAN', ufCrm7Deal: 600 }],
            '1038': [
                { id: 21, stageId: 'DT1038_9:PLAN', ufCrm8BaseDeal: 'D_77' },
            ],
        },
    };

    it('force=N при чужой основной: уступаем — закрыта только входная и её привязки, ничего не создано', async () => {
        const { handler, journal, bitrix } = makeHandler(foreignWorld);
        await handler.handleHooks('d.b24.ru', {
            h2: hook(EnumColdCallEntityType.DEAL, '600', EnumColdCallForce.N),
        });

        expect(of(journal, 'deal.update').map(([, key]) => key)).toEqual([
            'xo2_close_deal_h2_600',
            // Уступили — но хук отработал, и подстраховка это фиксирует.
            'xo2_sent_h2',
        ]);
        // Вместе с отметкой «отправлен» сбрасывается разовый «с очищением».
        const sent = of(journal, 'deal.update').find(
            ([, key]) => key === 'xo2_sent_h2',
        );
        const sentFields = sent?.[3] as Record<string, unknown> | undefined;
        expect(sentFields?.UF_CRM_OP_XO_IS_FORCE).toBe('0');
        expect(typeof sentFields?.UF_CRM_OP_XO_REVIVE_SENT_AT).toBe('string');
        expect(of(journal, 'task.complete').map(([, , id]) => id)).toEqual([
            41,
        ]);
        expect(of(journal, 'item.update').map(([, key]) => key)).toEqual([
            'xo2_close_pres_h2_11',
        ]);
        expect(of(journal, 'deal.set')).toHaveLength(0);
        expect(of(journal, 'task.add')).toHaveLength(0);
        expect(of(journal, 'listItem.add')).toHaveLength(0);
        // Уступили — ни лидов, ни контактов не читаем и не переназначаем.
        expect(bitrix.lead.getList).not.toHaveBeenCalled();
        expect(of(journal, 'deal.contactItemsGet')).toHaveLength(0);
        expect(of(journal, 'lead.update')).toHaveLength(0);
        expect(of(journal, 'contact.update')).toHaveLength(0);

        const timeline = of(journal, 'timeline.add').map(([, key, data]) => [
            key,
            (data as Row).COMMENT,
        ]);
        expect(timeline.map(([key]) => key)).toEqual([
            'xo2_tl_h2_0_deal_600',
            'xo2_tl_h2_1_deal_77',
        ]);
        expect(String(timeline[0][1])).toContain(
            '<b>Холодный старт уступлен</b>: клиент в работе у Иван Петров',
        );
        expect(String(timeline[1][1])).toContain(
            '<b>Попытка взять вашего клиента в работу</b>: Вадим Савчук',
        );
        expect(bitrix.imNotify.systemAdd).toHaveBeenCalledWith(
            expect.objectContaining({
                USER_ID: 448,
                MESSAGE: expect.stringContaining(
                    '[B]У вас попытались забрать клиента в работу[/B]',
                ) as string,
            }),
        );
        // Записи таймлайна уехали: группа yield закрыта и отправлена.
        expect(bitrix.api.callBatchWithConcurrency).toHaveBeenCalled();
    });

    it('force=N без чужой работы: полный старт без COMPANY_ID, с лидом и контактом входной', async () => {
        const world: World = {
            companies: [],
            deals: [
                {
                    ID: '600',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:WARM',
                    COMPANY_ID: '',
                    ASSIGNED_BY_ID: '447',
                    LEAD_ID: '12',
                    CONTACT_ID: '9',
                },
            ],
            tasks: [],
            items: {},
            contacts: { deal_600: [9] },
        };
        const { handler, journal, bitrix } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h3: hook(EnumColdCallEntityType.DEAL, '600', EnumColdCallForce.N),
        });

        // Корень — сама сделка (sales_base): сохранена и обновлена как основная.
        expect(of(journal, 'deal.update').map(([, key]) => key)).toEqual([
            'update_base_deal_600',
            'xo2_sent_h3',
        ]);
        const [, , , basePayload] = of(journal, 'deal.update')[0];
        expect(basePayload).not.toHaveProperty('COMPANY_ID');
        expect(journal).toContainEqual([
            'deal.set',
            'new_cold_deal_deal_600',
            expect.objectContaining({
                CONTACT_ID: '9',
                LEAD_ID: '12',
                UF_CRM_TO_BASE_SALES: '600',
            }),
        ]);
        expect(journal).toContainEqual([
            'task.add',
            'bx_task_add_deal_600',
            expect.objectContaining({
                // ХО-сделки в задаче нет: на её воронку у менеджеров нет прав.
                UF_CRM_TASK: ['D_600', 'L_12'],
            }),
        ]);
        expect(of(journal, 'company.update')).toHaveLength(0);
        // Контакт сделки — новому ответственному (компании нет).
        expect(of(journal, 'contact.update')).toEqual([
            [
                'contact.update',
                'xo2_h3_contact_9',
                9,
                { ASSIGNED_BY_ID: '447' },
            ],
        ]);
        expect(bitrix.imNotify.systemAdd).not.toHaveBeenCalled();
        expect(of(journal, 'timeline.add').map(([, key]) => key)).toEqual([
            'xo2_tl_h3_0_deal_600',
        ]);
    });
});

describe('ColdHooksHandlerV2Service — адресный ХО принимает ждущую заявку', () => {
    const world: World = {
        companies: [],
        deals: [
            {
                ID: '600',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '',
                ASSIGNED_BY_ID: '447',
                LEAD_ID: '',
                UF_CRM_DEAL_FROM_LEAD_ID: 'L_12',
                UF_CRM_OP_LEAD_ASSIGNED_AT: '2026-09-16T16:20:47+03:00',
            },
        ],
        tasks: [],
        items: {},
        leads: [
            {
                ID: '12',
                ASSIGNED_BY_ID: '448',
                STATUS_ID: 'PBX_ASSIGNED',
                STATUS_SEMANTIC_ID: 'P',
                CONTACT_ID: '56',
                UF_CRM_OP_LEAD_ASSIGNED_AT: '2026-09-16T16:20:47+03:00',
                UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY: [
                    '16.09.2026 16:20 — ХО назначен: Иван Петров',
                ],
            },
        ],
        contacts: { lead_12: [55] },
    };

    it('лид уходит новому ответственному, таймеры лида и сделки сняты, в истории — передача и принятие', async () => {
        const { handler, journal, bitrix } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h4: hook(EnumColdCallEntityType.DEAL, '600', EnumColdCallForce.N),
        });

        expect(bitrix.lead.getList).toHaveBeenCalledWith(
            { ID: [12] },
            expect.any(Array),
        );
        const leadUpdates = of(journal, 'lead.update');
        expect(leadUpdates).toHaveLength(1);
        const [, key, leadId, fields] = leadUpdates[0] as [
            string,
            string,
            number,
            Row,
        ];
        expect(key).toBe('xo2_lead_h4_12');
        expect(leadId).toBe(12);
        expect(fields).toMatchObject({
            ASSIGNED_BY_ID: '447',
            STATUS_ID: 'PBX_TAKEN_IN_WORK',
            UF_CRM_OP_LEAD_ASSIGNED_AT: '',
            UF_CRM_OP_LEAD_ACCEPTED_BY: 447,
            UF_CRM_MANAGER_OP: 447,
        });
        const history = fields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history[1]).toContain('ХО передан: Иван Петров → Вадим Савчук');
        expect(history[2]).toContain(
            'Заявка принята в работу: Вадим Савчук (адресный ХО)',
        );

        const basePayload = of(journal, 'deal.update')[0][3];
        expect(basePayload).toMatchObject({
            UF_CRM_OP_LEAD_ASSIGNED_AT: '',
            UF_CRM_OP_LEAD_ACCEPTED_BY: 447,
        });

        // Контакты лида: из contact.items и штатный CONTACT_ID.
        expect(of(journal, 'contact.update').map(([, key]) => key)).toEqual([
            'xo2_h4_contact_55',
            'xo2_h4_contact_56',
        ]);
    });

    it('принятая заявка получает нового ответственного, закрытая не трогается; основная принимается и без таймера', async () => {
        const accepted: World = {
            ...world,
            deals: [{ ...world.deals[0], UF_CRM_OP_LEAD_ASSIGNED_AT: '' }],
            leads: [
                {
                    ...world.leads![0],
                    UF_CRM_OP_LEAD_ASSIGNED_AT: '',
                    UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY: [
                        '16.09.2026 16:20 — ХО назначен: Иван Петров',
                        '16.09.2026 16:30 — Заявка принята в работу: Иван Петров',
                    ],
                },
                { ...world.leads![0], ID: '13', STATUS_SEMANTIC_ID: 'F' },
            ],
        };
        const { handler, journal } = makeHandler(accepted);
        await handler.handleHooks('d.b24.ru', {
            h5: hook(EnumColdCallEntityType.DEAL, '600', EnumColdCallForce.N),
        });

        const leadUpdates = of(journal, 'lead.update');
        expect(leadUpdates.map(([, key]) => key)).toEqual(['xo2_lead_h5_12']);
        const fields = leadUpdates[0][3] as Row;
        // Заявка уже принята: полей принятия нет, только смена хозяина.
        expect(Object.keys(fields).sort()).toEqual([
            'ASSIGNED_BY_ID',
            'UF_CRM_MANAGER_OP',
            'UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY',
        ]);
        expect(fields.ASSIGNED_BY_ID).toBe('447');
        expect(fields.UF_CRM_MANAGER_OP).toBe(447);
        const history = fields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history[2]).toContain('ХО передан: Иван Петров → Вадим Савчук');

        const basePayload = of(journal, 'deal.update')[0][3];
        expect(basePayload).toMatchObject({
            ASSIGNED_BY_ID: '447',
            STAGE_ID: 'C17:PREPARATION',
            UF_CRM_OP_LEAD_ASSIGNED_AT: '',
            UF_CRM_OP_LEAD_ACCEPTED_BY: 447,
        });
    });
});

describe('ColdHooksHandlerV2Service — вход-компания: лиды основной сделки', () => {
    const world: World = {
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [
            {
                ID: '500',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '448',
                LEAD_ID: '',
                UF_CRM_DEAL_FROM_LEAD_ID: 'L_12',
            },
        ],
        tasks: [],
        items: {},
        leads: [
            {
                ID: '12',
                ASSIGNED_BY_ID: '448',
                // Лид уже на презентации — статус назад не откатываем.
                STATUS_ID: 'UC_PRES',
                STATUS_SEMANTIC_ID: 'P',
                UF_CRM_OP_LEAD_ASSIGNED_AT: '2026-09-16T16:20:47+03:00',
                UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY: [
                    '16.09.2026 16:20 — ХО назначен: Иван Петров',
                ],
            },
        ],
        contacts: { lead_12: [55], company_7: [70] },
    };

    it('лид сохранённой основной переназначается и принимается без отката статуса', async () => {
        const { handler, journal, bitrix } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h6: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.Y),
        });

        expect(bitrix.lead.getList).toHaveBeenCalledWith(
            { ID: [12] },
            expect.any(Array),
        );
        const [, key, leadId, fields] = of(journal, 'lead.update')[0] as [
            string,
            string,
            number,
            Row,
        ];
        expect([key, leadId]).toEqual(['xo2_lead_h6_12', 12]);
        expect(fields).toMatchObject({
            ASSIGNED_BY_ID: '447',
            UF_CRM_OP_LEAD_ASSIGNED_AT: '',
            UF_CRM_OP_LEAD_ACCEPTED_BY: 447,
        });
        expect(fields).not.toHaveProperty('STATUS_ID');
        expect(
            of(journal, 'contact.update').map(([, contactKey]) => contactKey),
        ).toEqual(
            expect.arrayContaining(['xo2_h6_contact_55', 'xo2_h6_contact_70']),
        );
    });
});

describe('ColdHooksHandlerV2Service — два хука в одном окне', () => {
    it('чтение и закрытие обоих идут ДО записи; группы создания уезжают одним flush', async () => {
        const world: World = {
            companies: [
                { ID: '7', TITLE: 'ООО Ромашка' },
                { ID: '8', TITLE: 'ООО Лютик' },
            ],
            deals: [
                {
                    ID: '500',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:WARM',
                    COMPANY_ID: '7',
                    ASSIGNED_BY_ID: '447',
                },
                {
                    ID: '800',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:WARM',
                    COMPANY_ID: '8',
                    ASSIGNED_BY_ID: '447',
                },
            ],
            tasks: [],
            items: {},
            contacts: { company_7: [71], company_8: [81] },
        };
        const { handler, journal, bitrix } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.N),
            h2: hook(EnumColdCallEntityType.COMPANY, '8', EnumColdCallForce.N),
        });
        const names = journal.map(([n]) => n);
        // Все чтения (фаза 1) раньше первой записи создания (фаза 2): иначе
        // группа хука 1 уехала бы чужим батчем вместе с чтениями хука 2.
        const READS = [
            'deal.get',
            'company.get',
            'deal.getList',
            'task.getList',
            // Контакты адресного ХО — тоже фаза чтения.
            'deal.contactItemsGet',
            'company.contactItemsGet',
            'lead.contactItemsGet',
            'lead.getList',
        ];
        const CREATES = [
            'company.update',
            'deal.set',
            'task.add',
            'listItem.add',
            'timeline.add',
            'contact.update',
        ];
        const readIdx = names
            .map((n, i) => (READS.includes(n) ? i : -1))
            .filter(i => i >= 0);
        const createIdx = names
            .map((n, i) => (CREATES.includes(n) ? i : -1))
            .filter(i => i >= 0);
        expect(readIdx.length).toBeGreaterThan(0);
        expect(createIdx.length).toBeGreaterThan(0);
        expect(Math.max(...readIdx)).toBeLessThan(Math.min(...createIdx));
        // Обе группы создания: по одной ХО-сделке и задаче на компанию.
        expect(of(journal, 'deal.set').map(([, key]) => key)).toEqual([
            'new_cold_deal_7',
            'new_cold_deal_8',
        ]);
        expect(of(journal, 'task.add').map(([, key]) => key)).toEqual([
            'bx_task_add_7',
            'bx_task_add_8',
        ]);
        expect(of(journal, 'contact.update').map(([, key]) => key)).toEqual([
            'xo2_h1_contact_71',
            'xo2_h2_contact_81',
        ]);
        // Между фазой чтения и итоговым flush чужие батчи группы не уносят:
        // после последней записи создания ровно один вызов батча.
        const calls = (bitrix.api.callBatchWithConcurrency as jest.Mock).mock
            .calls.length;
        expect(calls).toBeGreaterThan(0);
        expect(bitrix.imNotify.systemAdd).not.toHaveBeenCalled();
    });
});

describe('ColdHooksHandlerV2Service — пустое окно', () => {
    it('без хуков не трогает портал', async () => {
        const { handler, journal, bitrix } = makeHandler({
            companies: [],
            deals: [],
            tasks: [],
            items: {},
        });
        await handler.handleHooks('d.b24.ru', {});
        expect(journal).toEqual([]);
        expect(bitrix.api.callBatchWithConcurrency).not.toHaveBeenCalled();
    });
});

/**
 * Вторая фаза подстраховки. Робот ставит «взято в очередь» ПЕРЕД вызовом,
 * бэкенд — «хук отправлен» после обработки; крон досылает те элементы, где
 * первая метка новее второй.
 *
 * Без этой записи КАЖДЫЙ нормально отработавший хук выглядел бы для крона
 * недоехавшим, и клиент получал бы второй холодный звонок через порог
 * досылки. Проверяем именно факт записи, а не её значение.
 */
describe('ColdHooksHandlerV2Service — отметка «хук отработал»', () => {
    const world: World = {
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [],
        tasks: [],
        items: {},
    };

    const sentMarks = (journal: Array<[string, ...unknown[]]>) =>
        of(journal, 'company.update').filter(([, , , fields]) =>
            Object.keys((fields ?? {}) as Record<string, unknown>).includes(
                'UF_CRM_OP_XO_REVIVE_SENT_AT',
            ),
        );

    it('после обработки метка ставится на сущность входа хука', async () => {
        const { handler, journal } = makeHandler(world);

        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.N),
        });

        expect(sentMarks(journal)).toHaveLength(1);
    });
});

/**
 * «Выигрывает первый» (gsr 20.11.2026): хук ждал в очереди, менеджер
 * запустил ХО ещё раз — отработали оба, второй перезаписал первый.
 */
describe('ColdHooksHandlerV2Service — повторный запуск по клиенту', () => {
    const world: World = {
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [],
        tasks: [],
        items: {},
    };
    const launched = (id: string, acceptedAt: number): IColdCallData => ({
        ...hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.N),
        launch: { id, acceptedAt },
    });
    const since = <T>(journal: T[], from: number): T[] => journal.slice(from);

    it('второй запуск, принятый пока шёл первый, не выполняется и объясняется в карточке', async () => {
        const { handler, journal } = makeHandler(world);
        const now = Date.now();

        await handler.handleHooks('d.b24.ru', {
            h1: launched('L1', now - 60_000),
        });
        expect(of(journal, 'deal.set').length).toBeGreaterThan(0);

        const from = journal.length;
        await handler.handleHooks('d.b24.ru', {
            h2: launched('L2', now - 30_000),
        });
        const second = since(journal, from);

        expect(of(second, 'deal.set')).toHaveLength(0);
        expect(JSON.stringify(of(second, 'timeline.add'))).toContain(
            XO_LAUNCH_REPEAT_NOTE,
        );
        // Хук отработал: метка «отправлен» есть — крон не дошлёт.
        expect(JSON.stringify(of(second, 'company.update'))).toContain(
            'UF_CRM_OP_XO_REVIVE_SENT_AT',
        );
    });

    it('запуск после завершения предыдущего — обычная работа', async () => {
        const { handler, journal } = makeHandler(world);

        await handler.handleHooks('d.b24.ru', {
            h1: launched('L1', Date.now() - 60_000),
        });
        const from = journal.length;
        await handler.handleHooks('d.b24.ru', {
            h3: launched('L3', Date.now() + 60_000),
        });

        expect(of(since(journal, from), 'deal.set').length).toBeGreaterThan(0);
    });

    it('то же окно доставлено второй раз — ни работы, ни записи в карточку', async () => {
        const { handler, journal } = makeHandler(world);
        const first = { h1: launched('L1', Date.now() - 60_000) };

        await handler.handleHooks('d.b24.ru', first);
        const from = journal.length;
        await handler.handleHooks('d.b24.ru', first);
        const again = since(journal, from);

        expect(of(again, 'deal.set')).toHaveLength(0);
        expect(of(again, 'timeline.add')).toHaveLength(0);
    });

    it('после окна карточка больше не «ждёт обработки»', async () => {
        const launches = new InMemoryLaunchRegistry();
        const launch = { id: 'L1', acceptedAt: Date.now() };
        await launches.markPending('d.b24.ru', 'company:7', launch);
        const { handler } = makeHandler(world, undefined, launches);

        await handler.handleHooks('d.b24.ru', {
            h1: { ...launched('L1', launch.acceptedAt) },
        });

        expect(await launches.pending('d.b24.ru', ['company:7'])).toEqual(
            new Set(),
        );
    });
});

/**
 * Вход-сделка, У КОТОРОЙ ЕСТЬ КОМПАНИЯ.
 *
 * Корнем работы становится компания, но робот заполнял поля события НА
 * СДЕЛКЕ — он же её и отправлял. Если читать поля по корню, в карточке
 * компании не найдётся ничего, и звонок молча не поставится (ровно это и
 * случилось на сделке 25521, 13.09.2026).
 */
describe('ColdHooksHandlerV2Service — поля читаются со входа хука', () => {
    const world: World = {
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [
            {
                ID: '600',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:NEW',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '447',
                // Робот заполнил событие именно здесь.
                UF_CRM_XO_RESPONSIBLE: '447',
                UF_CRM_XO_DATE: '05.09.2026 11:00:00',
                UF_CRM_XO_NAME: 'ООО Ромашка',
            },
        ],
        tasks: [],
        items: {},
    };

    /** Хук без данных события в query — всё должно прийти из карточки. */
    const bareHook = (): IColdCallData => ({
        entityType: EnumColdCallEntityType.DEAL,
        entityId: '600',
        isTmc: EnumColdCallIsTmc.N,
    });

    it('вход-сделка с компанией: звонок ставится по полям СДЕЛКИ', async () => {
        const { handler, journal } = makeHandler(world);

        await handler.handleHooks('d.b24.ru', { h9: bareHook() });

        // Работа создана: появилась холодная сделка.
        expect(of(journal, 'deal.set').length).toBeGreaterThan(0);
    });

    it('данных нет нигде → в таймлайн уходит объяснение, а не тишина', async () => {
        const bare: World = {
            ...world,
            deals: [
                {
                    ID: '600',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:NEW',
                    COMPANY_ID: '7',
                    ASSIGNED_BY_ID: '447',
                },
            ],
        };
        const { handler, journal } = makeHandler(bare);

        await handler.handleHooks('d.b24.ru', { h9: bareHook() });

        expect(of(journal, 'deal.set')).toHaveLength(0);
        const notes = of(journal, 'timeline.add');
        expect(notes.length).toBeGreaterThan(0);
        /*
         * Запись должна лечь В КАРТОЧКУ, ИЗ КОТОРОЙ ЗАПУСКАЛИ. У входа-сделки
         * с компанией корнем работы становится компания, и объяснение
         * уезжало в чужую карточку — снаружи это выглядело как «вообще
         * ничего не произошло» (сделка 25391, 13.09.2026).
         */
        const [, , payload] = notes[0] as [
            string,
            string,
            { ENTITY_TYPE: string; ENTITY_ID: number },
        ];
        expect(payload.ENTITY_TYPE).toBe('deal');
        expect(payload.ENTITY_ID).toBe(600);
    });
});

/*
 * garant 09.11.2026: один 500 портала на чтении смарта для очередной сделки
 * ронял ВСЁ окно (85 сделок без работы, у 8 старая уже закрыта), а упавший
 * чанк записи молча терялся с «finished». Теперь сбой — только у своей сделки.
 */
describe('ColdHooksHandlerV2Service — сбой одной сделки не роняет окно', () => {
    const twoCompanies = (): World => ({
        companies: [
            { ID: '7', TITLE: 'ООО Ромашка' },
            { ID: '8', TITLE: 'ООО Лютик' },
        ],
        deals: [
            {
                ID: '500',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '447',
            },
            {
                ID: '800',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '8',
                ASSIGNED_BY_ID: '447',
            },
        ],
        tasks: [],
        items: {},
    });

    it('портал упал на чтении связей первой сделки — вторая обработана, у первой нет метки', async () => {
        const { handler, journal, bitrix } = makeHandler(twoCompanies());
        // Первое чтение смарта — 500 портала (как 09.11 в 10:00:05), дальше норма.
        (bitrix.item.listAll as jest.Mock).mockImplementationOnce(() =>
            Promise.reject(new Error('Request failed with status code 500')),
        );

        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.N),
            h2: hook(EnumColdCallEntityType.COMPANY, '8', EnumColdCallForce.N),
        });

        expect(of(journal, 'deal.set').map(([, key]) => key)).toEqual([
            'new_cold_deal_8',
        ]);
        expect(of(journal, 'task.add').map(([, key]) => key)).toEqual([
            'bx_task_add_8',
        ]);
        // Метка «хук отправлен» только у обработанной: упавшую дошлёт подстраховка.
        const marks = of(journal, 'company.update')
            .map(([, key]) => String(key))
            .filter(key => key.startsWith('xo2_sent_'));
        expect(marks).toEqual(['xo2_sent_h2']);
        expect(bitrix.api.callBatchWithConcurrency).toHaveBeenCalled();
    });

    it('записи уходят строгим батчем: упавший чанк — исключение, а не молчание', async () => {
        const { handler, bitrix } = makeHandler(twoCompanies());

        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.N),
        });

        expect(bitrix.api.callBatchWithConcurrency).toHaveBeenCalledWith(
            1,
            expect.objectContaining({ strict: true }),
        );
    });
});

describe('ColdHooksHandlerV2Service — смарты читаются один раз на окно', () => {
    it('два хука: открытые элементы «Презентаций» и «ЗПР» прочитаны по разу, а не на каждую сделку', async () => {
        const world: World = {
            companies: [
                { ID: '7', TITLE: 'ООО Ромашка' },
                { ID: '8', TITLE: 'ООО Лютик' },
            ],
            deals: [
                {
                    ID: '500',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:WARM',
                    COMPANY_ID: '7',
                    ASSIGNED_BY_ID: '447',
                },
                {
                    ID: '800',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:WARM',
                    COMPANY_ID: '8',
                    ASSIGNED_BY_ID: '447',
                },
            ],
            tasks: [],
            items: {},
        };
        const { handler, journal, bitrix } = makeHandler(world);

        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.N),
            h2: hook(EnumColdCallEntityType.COMPANY, '8', EnumColdCallForce.N),
        });

        // Раньше — 4 чтения (2 смарта × 2 сделки); 85 сделок утром 09.11
        // давали 170 полных перечитываний открытых элементов.
        expect(bitrix.item.listAll).toHaveBeenCalledTimes(2);
        expect(of(journal, 'deal.set')).toHaveLength(2);
    });
});

describe('ColdHooksHandlerV2Service — клиент новых сделок: контакты и название', () => {
    /** Компания без открытой основной: запуск создаёт и основную, и ХО. */
    const world = (): World => ({
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [],
        tasks: [],
        items: {},
        contacts: { company_7: [91, 92] },
    });
    const run = async (
        settings?: HandlerSettings | null,
        data: World = world(),
    ) => {
        const { handler, journal } = makeHandler(data, settings);
        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.N),
        });
        const set = (key: string): Row =>
            (of(journal, 'deal.set').find(([, k]) => k === key)?.[2] ??
                {}) as Row;
        return {
            journal,
            base: set('new_base_deal_7'),
            xo: set('new_cold_deal_7'),
        };
    };

    it('обе новые сделки получают контакты компании (garant 7719: в сделке ХО не было ни одного)', async () => {
        const { base, xo } = await run();
        for (const deal of [base, xo]) {
            expect(deal).toMatchObject({
                COMPANY_ID: '7',
                CONTACT_ID: '91',
                CONTACT_IDS: [91, 92],
            });
        }
    });

    it('по умолчанию название основной не задаётся — как раньше, называет Битрикс', async () => {
        const { base, xo } = await run();
        expect(base).not.toHaveProperty('TITLE');
        expect(xo.TITLE).toBe('Холодный обзвон ООО Ромашка');
    });

    it('настройка «по названию клиента» — основная называется как компания, ХО не меняется', async () => {
        const { base, xo } = await run({
            xoStartBaseDealTitle: XO_START_BASE_DEAL_TITLE_MODE.client,
        });
        expect(base.TITLE).toBe('ООО Ромашка');
        expect(xo.TITLE).toBe('Холодный обзвон ООО Ромашка');
    });

    it('названия выключены на портале — «по клиенту» запуска ХО не действует', async () => {
        const { base, xo } = await run({
            xoStartBaseDealTitle: XO_START_BASE_DEAL_TITLE_MODE.client,
            baseDealTitleAssign: false,
        });
        expect(base).not.toHaveProperty('TITLE');
        expect(xo.TITLE).toBe('Холодный обзвон ООО Ромашка');
    });

    it('настройки не прочитались — работа создаётся, название ставит Битрикс', async () => {
        const { base, xo } = await run(null);
        expect(base).not.toHaveProperty('TITLE');
        expect(base).toMatchObject({ CONTACT_IDS: [91, 92] });
        expect(xo).toMatchObject({ CONTACT_IDS: [91, 92] });
    });

    it('существующая основная не переименовывается и её контакты не трогаются', async () => {
        const { journal, xo } = await run(
            { xoStartBaseDealTitle: XO_START_BASE_DEAL_TITLE_MODE.client },
            {
                ...world(),
                deals: [
                    {
                        ID: '500',
                        CATEGORY_ID: '17',
                        STAGE_ID: 'C17:WARM',
                        COMPANY_ID: '7',
                        ASSIGNED_BY_ID: '447',
                    },
                ],
                contacts: { deal_500: [91], company_7: [91, 92] },
            },
        );
        const update = of(journal, 'deal.update').find(
            ([, key]) => key === 'update_base_deal_500',
        )?.[3] as Row;
        expect(update).toBeDefined();
        expect(update).not.toHaveProperty('TITLE');
        expect(update).not.toHaveProperty('CONTACT_IDS');
        expect(update).not.toHaveProperty('CONTACT_ID');
        // Новая ХО-сделка контакты клиента получает и при живой основной.
        expect(xo).toMatchObject({ CONTACT_IDS: [91, 92] });
    });
});

/**
 * Обход занятых клиентов (`skipBusy=Y`, владелец 16.12.2026). alfacentr:
 * обзвон поставили списком, у половины клиентов уже была открытая основная —
 * её забрали, рабочие задачи коллег закрыли. С флагом такой клиент
 * пропускается целиком; без флага всё как раньше.
 */
describe('ColdHooksHandlerV2Service — обход занятых клиентов (skipBusy)', () => {
    const busyWorld = (owner: string): World => ({
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [
            {
                ID: '500',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: owner,
            },
            {
                ID: '510',
                CATEGORY_ID: '48',
                STAGE_ID: 'C48:PLAN',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: owner,
                UF_CRM_TO_BASE_SALES: '500',
            },
        ],
        tasks: [{ id: '31', ufCrmTask: ['CO_7', 'D_500'] }],
        items: {
            '1040': [{ id: 11, stageId: 'DT1040_9:PLAN', ufCrm7BaseDeal: 500 }],
            '1038': [
                { id: 21, stageId: 'DT1038_9:PLAN', ufCrm8Company: 'CO_7' },
            ],
        },
        contacts: { deal_500: [91], company_7: [91, 92] },
    });
    const skipHook = (
        entityType: EnumColdCallEntityType,
        entityId: string,
        force: EnumColdCallForce,
        skipBusy: EnumColdCallSkipBusy = EnumColdCallSkipBusy.Y,
    ): IColdCallData => ({ ...hook(entityType, entityId, force), skipBusy });
    /** Всё, чем холодный старт меняет работу клиента. */
    const workWrites = (journal: Array<[string, ...unknown[]]>) =>
        [
            'deal.set',
            'task.add',
            'task.complete',
            'item.update',
            'listItem.add',
            'lead.update',
            'contact.update',
        ].flatMap(name => of(journal, name));

    it('чужая открытая основная, force=Y: ничего не закрыто, не создано и не переназначено', async () => {
        const { handler, journal, bitrix } = makeHandler(busyWorld('448'));
        await handler.handleHooks('d.b24.ru', {
            h1: skipHook(
                EnumColdCallEntityType.COMPANY,
                '7',
                EnumColdCallForce.Y,
            ),
        });

        expect(workWrites(journal)).toEqual([]);
        expect(of(journal, 'deal.update')).toEqual([]);
        // Компании — только метка «хук отработал», ответственный не меняется.
        const companyUpdates = of(journal, 'company.update');
        expect(companyUpdates.map(([, key]) => key)).toEqual(['xo2_sent_h1']);
        expect(companyUpdates[0][3]).not.toHaveProperty('ASSIGNED_BY_ID');
        expect(
            typeof (companyUpdates[0][3] as Row).UF_CRM_OP_XO_REVIVE_SENT_AT,
        ).toBe('string');
        // Владельцу сделки ничего не шлём — его работа не тронута.
        expect(bitrix.imNotify.systemAdd).not.toHaveBeenCalled();
    });

    it('пояснение ложится в карточку запуска: чья сделка мешает', async () => {
        const { handler, journal } = makeHandler(busyWorld('448'));
        await handler.handleHooks('d.b24.ru', {
            h1: skipHook(
                EnumColdCallEntityType.COMPANY,
                '7',
                EnumColdCallForce.Y,
            ),
        });

        const notes = of(journal, 'timeline.add');
        expect(notes).toHaveLength(1);
        const payload = notes[0][2] as {
            ENTITY_TYPE: string;
            ENTITY_ID: number;
            COMMENT: string;
        };
        expect(payload.ENTITY_TYPE).toBe('company');
        expect(payload.ENTITY_ID).toBe(7);
        // Запись уходит batch-командой: «#» и переносы экранированы транспортом.
        const comment = decodeURIComponent(payload.COMMENT);
        expect(comment).toContain(
            '<b>Холодный обзвон не поставлен</b>: клиент уже в работе.',
        );
        expect(comment).toContain('#500</a> — Иван Петров');
    });

    it('основная самого ответственного обзвона — тоже работа: обход', async () => {
        const { handler, journal } = makeHandler(busyWorld('447'));
        await handler.handleHooks('d.b24.ru', {
            h1: skipHook(
                EnumColdCallEntityType.COMPANY,
                '7',
                EnumColdCallForce.N,
            ),
        });

        expect(workWrites(journal)).toEqual([]);
        expect(of(journal, 'deal.update')).toEqual([]);
        expect(JSON.stringify(of(journal, 'timeline.add'))).toContain(
            'Холодный обзвон не поставлен',
        );
    });

    it('запуск из самой открытой основной — она и есть работа: обход, запись в сделке', async () => {
        const { handler, journal } = makeHandler({
            companies: [],
            deals: [
                {
                    ID: '600',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:WARM',
                    COMPANY_ID: '',
                    ASSIGNED_BY_ID: '448',
                },
            ],
            tasks: [{ id: '41', ufCrmTask: ['D_600'] }],
            items: {},
        });
        await handler.handleHooks('d.b24.ru', {
            h2: skipHook(
                EnumColdCallEntityType.DEAL,
                '600',
                EnumColdCallForce.Y,
            ),
        });

        expect(workWrites(journal)).toEqual([]);
        // Сделке — только метка «хук отработал».
        expect(of(journal, 'deal.update').map(([, key]) => key)).toEqual([
            'xo2_sent_h2',
        ]);
        const [note] = of(journal, 'timeline.add');
        expect((note[2] as Row).ENTITY_TYPE).toBe('deal');
        expect((note[2] as Row).ENTITY_ID).toBe(600);
    });

    it('открытой основной нет — обычный старт', async () => {
        const { handler, journal } = makeHandler({
            companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
            deals: [
                {
                    ID: '490',
                    CATEGORY_ID: '17',
                    STAGE_ID: 'C17:WON',
                    COMPANY_ID: '7',
                    ASSIGNED_BY_ID: '448',
                },
            ],
            tasks: [],
            items: {},
        });
        await handler.handleHooks('d.b24.ru', {
            h1: skipHook(
                EnumColdCallEntityType.COMPANY,
                '7',
                EnumColdCallForce.N,
            ),
        });

        expect(of(journal, 'deal.set').length).toBeGreaterThan(0);
        expect(of(journal, 'task.add')).toHaveLength(1);
        expect(JSON.stringify(of(journal, 'timeline.add'))).not.toContain(
            'Холодный обзвон не поставлен',
        );
    });

    it('skipBusy=N — как без флага: force=Y забирает клиента', async () => {
        const { handler, journal } = makeHandler(busyWorld('448'));
        await handler.handleHooks('d.b24.ru', {
            h1: skipHook(
                EnumColdCallEntityType.COMPANY,
                '7',
                EnumColdCallForce.Y,
                EnumColdCallSkipBusy.N,
            ),
        });

        expect(of(journal, 'deal.update').map(([, key]) => key)).toEqual(
            expect.arrayContaining([
                'xo2_close_deal_h1_510',
                'update_base_deal_500',
            ]),
        );
        expect(of(journal, 'task.complete').map(([, , id]) => id)).toEqual([
            31,
        ]);
        expect(of(journal, 'task.add')).toHaveLength(1);
    });

    it('в одном окне: занятый клиент пропущен, свободный получает обзвон', async () => {
        const world = busyWorld('448');
        world.companies.push({ ID: '8', TITLE: 'ООО Лютик' });
        const { handler, journal } = makeHandler(world);
        await handler.handleHooks('d.b24.ru', {
            h1: skipHook(
                EnumColdCallEntityType.COMPANY,
                '7',
                EnumColdCallForce.Y,
            ),
            h2: skipHook(
                EnumColdCallEntityType.COMPANY,
                '8',
                EnumColdCallForce.Y,
            ),
        });

        expect(of(journal, 'task.complete')).toEqual([]);
        expect(of(journal, 'task.add')).toHaveLength(1);
        expect(
            of(journal, 'company.update')
                .map(([, key]) => key)
                .filter(key => String(key).startsWith('xo2_sent_')),
        ).toEqual(expect.arrayContaining(['xo2_sent_h1', 'xo2_sent_h2']));
    });
});

/**
 * Клиент в работе → поставить работающему (`busy=assign`, владелец
 * 16.12.2026): задача и сделка ХО уходят ответственному открытой основной,
 * ничего не закрывается и не переназначается; вторая задача и возврат
 * основной в «Холодные» — по настройкам портала.
 */
describe('ColdHooksHandlerV2Service — клиент в работе, поставить работающему (busy=assign)', () => {
    const assignWorld = (
        owner: string,
        tasks: World['tasks'] = [
            { id: '31', ufCrmTask: ['CO_7', 'D_500'], responsibleId: owner },
        ],
        company: Row = { ID: '7', TITLE: 'ООО Ромашка' },
    ): World => ({
        companies: [company],
        deals: [
            {
                ID: '500',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: owner,
            },
            {
                ID: '510',
                CATEGORY_ID: '48',
                STAGE_ID: 'C48:PLAN',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: owner,
                UF_CRM_TO_BASE_SALES: '500',
            },
        ],
        tasks,
        items: {
            '1040': [{ id: 11, stageId: 'DT1040_9:PLAN', ufCrm7BaseDeal: 500 }],
            '1038': [
                { id: 21, stageId: 'DT1038_9:PLAN', ufCrm8Company: 'CO_7' },
            ],
        },
        contacts: { deal_500: [91], company_7: [91, 92] },
    });
    const assignHook = (
        entityId = '7',
        force = EnumColdCallForce.N,
    ): IColdCallData => ({
        ...hook(EnumColdCallEntityType.COMPANY, entityId, force),
        busy: 'assign',
    });
    const baseUpdate = (journal: Array<[string, ...unknown[]]>) =>
        of(journal, 'deal.update').find(
            ([, key]) => key === 'update_base_deal_500',
        )?.[3] as Row | undefined;
    const closes = (journal: Array<[string, ...unknown[]]>) =>
        of(journal, 'deal.update').filter(([, key]) =>
            String(key).startsWith('xo2_close_'),
        );
    const settingsWith = (over: Partial<HandlerSettings>): HandlerSettings => ({
        xoStartBaseDealTitle: XO_START_BASE_DEAL_TITLE_MODE.default,
        ...over,
    });

    it('чужая основная: задача и сделка ХО — работающему, его работа не тронута, основная на своей стадии и ответственном', async () => {
        const { handler, journal, bitrix } = makeHandler(
            assignWorld('448', []),
        );
        await handler.handleHooks('d.b24.ru', { h1: assignHook() });

        // Ничего не закрыто и не переназначено.
        expect(closes(journal)).toEqual([]);
        expect(of(journal, 'task.complete')).toEqual([]);
        expect(of(journal, 'item.update')).toEqual([]);
        expect(of(journal, 'contact.update')).toEqual([]);
        // Основная и компания работающего не трогаются: в слепке нет полей
        // истории, а больше в этом режиме писать нечего.
        expect(baseUpdate(journal)).toBeUndefined();
        expect(of(journal, 'company.update').map(([, key]) => key)).toEqual([
            'xo2_sent_h1',
        ]);

        // Новая работа — на работающего (448), а не на ответственного из хука (447).
        expect(journal).toContainEqual([
            'deal.set',
            'new_cold_deal_7',
            expect.objectContaining({
                ASSIGNED_BY_ID: '448',
                UF_CRM_TO_BASE_SALES: '500',
            }),
        ]);
        const tasks = of(journal, 'task.add');
        expect(tasks).toHaveLength(1);
        expect(tasks[0][2]).toMatchObject({ RESPONSIBLE_ID: 448 });
        expect(of(journal, 'listItem.add')).toHaveLength(2);

        // Метка «хук отправлен» + сброс разовых признаков запуска.
        const sent = of(journal, 'company.update').find(
            ([, key]) => key === 'xo2_sent_h1',
        )?.[3] as Row;
        expect(sent).toMatchObject({ UF_CRM_OP_XO_IS_FORCE: '0' });
        // skip/assign в карточке остаются: их читают подстраховка и реанимация.
        expect(sent).not.toHaveProperty('UF_CRM_OP_XO_BUSY_MODE');

        // Push — только работающему.
        expect(bitrix.imNotify.systemAdd).toHaveBeenCalledTimes(1);
        expect(bitrix.imNotify.systemAdd).toHaveBeenCalledWith(
            expect.objectContaining({
                USER_ID: 448,
                TAG: 'xo2_cold_start_co_7_448',
                MESSAGE: expect.stringContaining(
                    '[B]Вам поставлен холодный обзвон[/B]',
                ) as string,
            }),
        );

        // Лента: карточка запуска — кому поставлено; основная работающего — что поставлено.
        const notes = of(journal, 'timeline.add').map(([, , payload]) => {
            const row = payload as {
                ENTITY_TYPE: string;
                ENTITY_ID: number;
                COMMENT: string;
            };
            return [
                row.ENTITY_TYPE,
                row.ENTITY_ID,
                decodeURIComponent(row.COMMENT),
            ] as const;
        });
        expect(notes.map(([type, id]) => [type, id])).toEqual([
            ['company', 7],
            ['deal', 500],
        ]);
        expect(notes[0][2]).toContain(
            '<b>Холодный обзвон поставлен работающему сотруднику</b>: Иван Петров',
        );
        expect(notes[1][2]).toContain('<b>Вам поставлен холодный обзвон</b>');
    });

    it('настройка «возвращать основную в „Холодные"» — стадия меняется, ответственный нет', async () => {
        const { handler, journal } = makeHandler(
            assignWorld('448', []),
            settingsWith({ xoStartBusyResetBaseStage: true }),
        );
        await handler.handleHooks('d.b24.ru', { h1: assignHook() });

        const base = baseUpdate(journal);
        expect(base).toMatchObject({ STAGE_ID: 'C17:PREPARATION' });
        expect(base).not.toHaveProperty('ASSIGNED_BY_ID');
        expect(closes(journal)).toEqual([]);
    });

    it('по умолчанию (skip_xo): у работающего уже есть открытая задача ХО — вторую не ставим, пояснение в карточке', async () => {
        const { handler, journal, bitrix } = makeHandler(
            assignWorld('448', [
                {
                    id: '31',
                    ufCrmTask: ['CO_7', 'D_500'],
                    responsibleId: '448',
                    title: 'Холодный обзвон ООО Ромашка',
                },
            ]),
        );
        await handler.handleHooks('d.b24.ru', { h1: assignHook() });

        expect(of(journal, 'task.add')).toEqual([]);
        expect(of(journal, 'deal.set')).toEqual([]);
        expect(of(journal, 'task.complete')).toEqual([]);
        expect(of(journal, 'company.update').map(([, key]) => key)).toEqual([
            'xo2_sent_h1',
        ]);
        expect(bitrix.imNotify.systemAdd).not.toHaveBeenCalled();
        const [note] = of(journal, 'timeline.add');
        const comment = decodeURIComponent((note[2] as Row).COMMENT as string);
        expect(comment).toContain(
            'у сотрудника Иван Петров уже есть открытая задача по клиенту',
        );
        expect(comment).toContain('#31 «Холодный обзвон ООО Ромашка»');
    });

    it('skip_xo: презентация работающего не мешает; skip_any — мешает; always — не мешает даже задача ХО', async () => {
        const presTask: World['tasks'] = [
            {
                id: '32',
                ufCrmTask: ['CO_7', 'D_500'],
                responsibleId: '448',
                title: 'Презентация ООО Ромашка',
            },
        ];
        const xoTask: World['tasks'] = [
            {
                id: '31',
                ufCrmTask: ['CO_7'],
                responsibleId: '448',
                title: 'Холодный обзвон ООО Ромашка',
            },
        ];

        const skipXo = makeHandler(assignWorld('448', presTask));
        await skipXo.handler.handleHooks('d.b24.ru', { h1: assignHook() });
        expect(of(skipXo.journal, 'task.add')).toHaveLength(1);

        const skipAny = makeHandler(
            assignWorld('448', presTask),
            settingsWith({ xoStartBusyDuplicateTask: 'skip_any' }),
        );
        await skipAny.handler.handleHooks('d.b24.ru', { h1: assignHook() });
        expect(of(skipAny.journal, 'task.add')).toEqual([]);

        const always = makeHandler(
            assignWorld('448', xoTask),
            settingsWith({ xoStartBusyDuplicateTask: 'always' }),
        );
        await always.handler.handleHooks('d.b24.ru', { h1: assignHook() });
        expect(of(always.journal, 'task.add')).toHaveLength(1);
    });

    it('режим из поля карточки «ОП ХО: клиент в работе» (путь подстраховки, в запросе busy нет)', async () => {
        const { handler, journal } = makeHandler(
            assignWorld('448', [], {
                ID: '7',
                TITLE: 'ООО Ромашка',
                UF_CRM_OP_XO_BUSY_MODE: 'assign',
            }),
        );
        await handler.handleHooks('d.b24.ru', {
            h1: hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.Y),
        });

        expect(closes(journal)).toEqual([]);
        expect(of(journal, 'task.add')[0][2]).toMatchObject({
            RESPONSIBLE_ID: 448,
        });
        // Основная работающего не тронута (полей истории в слепке нет).
        expect(baseUpdate(journal)).toBeUndefined();
    });

    it('основная без ответственного — клиент свободен: обычный старт на ответственного из хука', async () => {
        const { handler, journal } = makeHandler(assignWorld('0', []));
        await handler.handleHooks('d.b24.ru', { h1: assignHook() });

        expect(baseUpdate(journal)).toMatchObject({ ASSIGNED_BY_ID: '447' });
        expect(of(journal, 'task.add')[0][2]).toMatchObject({
            RESPONSIBLE_ID: 447,
        });
    });

    it('своя основная (ответственный хука и есть работающий) — обзвон ему же, без закрытия и сброса', async () => {
        const { handler, journal } = makeHandler(assignWorld('447', []));
        await handler.handleHooks('d.b24.ru', { h1: assignHook() });

        expect(closes(journal)).toEqual([]);
        expect(of(journal, 'task.add')[0][2]).toMatchObject({
            RESPONSIBLE_ID: 447,
        });
        expect(baseUpdate(journal)).toBeUndefined();
    });

    it('take из карточки — как force=Y: чужая работа закрывается, основная переходит ответственному хука, take сбрасывается', async () => {
        const { handler, journal } = makeHandler(
            assignWorld('448', undefined, {
                ID: '7',
                TITLE: 'ООО Ромашка',
                UF_CRM_OP_XO_BUSY_MODE: 'take',
            }),
        );
        // force в запросе не передан — иначе явный force=N перебил бы take из поля.
        await handler.handleHooks('d.b24.ru', {
            h1: {
                ...hook(
                    EnumColdCallEntityType.COMPANY,
                    '7',
                    EnumColdCallForce.N,
                ),
                force: undefined,
            },
        });

        expect(closes(journal).map(([, key]) => key)).toEqual([
            'xo2_close_deal_h1_510',
        ]);
        expect(of(journal, 'task.complete').map(([, , id]) => id)).toEqual([
            31,
        ]);
        expect(baseUpdate(journal)).toMatchObject({
            ASSIGNED_BY_ID: '447',
            STAGE_ID: 'C17:PREPARATION',
        });
        // take — разовый выбор: поле режима сбрасывается вместе с «ОП ХО с очищением?».
        const sentTake = of(journal, 'company.update').find(
            ([, key]) => key === 'xo2_sent_h1',
        )?.[3] as Row;
        expect(sentTake).toMatchObject({
            UF_CRM_OP_XO_IS_FORCE: '0',
            UF_CRM_OP_XO_BUSY_MODE: '',
        });
    });
});

/**
 * Границы режима assign: уволенный «работающий» и повтор запуска после
 * обхода (ревью 16.12.2026).
 */
describe('ColdHooksHandlerV2Service — клиент в работе: границы режима', () => {
    const world = (): World => ({
        companies: [{ ID: '7', TITLE: 'ООО Ромашка' }],
        deals: [
            {
                ID: '500',
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:WARM',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '448',
            },
        ],
        tasks: [
            { id: '31', ufCrmTask: ['CO_7', 'D_500'], responsibleId: '448' },
        ],
        items: {},
    });

    it('ответственный основной не работает — клиент свободен: полный старт на ответственного из хука и при force=N, уволенному ничего', async () => {
        const { handler, journal, bitrix } = makeHandler(
            world(),
            undefined,
            undefined,
            [448],
        );
        await handler.handleHooks('d.b24.ru', {
            h1: {
                ...hook(
                    EnumColdCallEntityType.COMPANY,
                    '7',
                    EnumColdCallForce.N,
                ),
                busy: 'assign',
            },
        });

        expect(of(journal, 'task.add')[0][2]).toMatchObject({
            RESPONSIBLE_ID: 447,
        });
        const base = of(journal, 'deal.update').find(
            ([, key]) => key === 'update_base_deal_500',
        )?.[3];
        expect(base).toMatchObject({ ASSIGNED_BY_ID: '447' });
        expect(JSON.stringify(of(journal, 'timeline.add'))).not.toContain(
            'уступлен',
        );
        expect(bitrix.imNotify.systemAdd).not.toHaveBeenCalled();
    });

    it('take в карточке залипать не должен: сбрасывается и при нехватке данных (хук не отработал)', async () => {
        const w = world();
        w.companies[0] = {
            ID: '7',
            TITLE: 'ООО Ромашка',
            UF_CRM_OP_XO_BUSY_MODE: 'take',
        };
        const { handler, journal } = makeHandler(w);
        await handler.handleHooks('d.b24.ru', {
            h1: {
                ...hook(
                    EnumColdCallEntityType.COMPANY,
                    '7',
                    EnumColdCallForce.N,
                ),
                deadline: undefined,
            },
        });

        expect(of(journal, 'task.add')).toEqual([]);
        const sent = of(journal, 'company.update').find(
            ([, key]) => key === 'xo2_sent_h1',
        )?.[3];
        expect(sent).toMatchObject({
            UF_CRM_OP_XO_IS_FORCE: '0',
            UF_CRM_OP_XO_BUSY_MODE: '',
        });
    });

    it('skip в карточке остаётся и при нехватке данных — его читают подстраховка и реанимация', async () => {
        const w = world();
        w.companies[0] = {
            ID: '7',
            TITLE: 'ООО Ромашка',
            UF_CRM_OP_XO_BUSY_MODE: 'skip',
        };
        const { handler, journal } = makeHandler(w);
        await handler.handleHooks('d.b24.ru', {
            h1: {
                ...hook(
                    EnumColdCallEntityType.COMPANY,
                    '7',
                    EnumColdCallForce.N,
                ),
                deadline: undefined,
            },
        });

        const sent = of(journal, 'company.update').find(
            ([, key]) => key === 'xo2_sent_h1',
        )?.[3];
        expect(sent).not.toHaveProperty('UF_CRM_OP_XO_BUSY_MODE');
    });

    it('свежая основная на уволенном, старая — на работающем: обзвон работающему, ничего не закрыто', async () => {
        const w = world();
        w.deals.push({
            ID: '600',
            CATEGORY_ID: '17',
            STAGE_ID: 'C17:WARM',
            COMPANY_ID: '7',
            ASSIGNED_BY_ID: '449',
        });
        // 600 свежее 500, но его ответственный 449 уволен; 500 на работающем 448.
        w.deals[0].ASSIGNED_BY_ID = '448';
        w.deals[1].ASSIGNED_BY_ID = '449';
        const { handler, journal } = makeHandler(w, undefined, undefined, [
            449,
        ]);
        await handler.handleHooks('d.b24.ru', {
            h1: {
                ...hook(
                    EnumColdCallEntityType.COMPANY,
                    '7',
                    EnumColdCallForce.Y,
                ),
                busy: 'assign',
            },
        });

        expect(of(journal, 'task.add')[0][2]).toMatchObject({
            RESPONSIBLE_ID: 448,
        });
        expect(of(journal, 'task.complete')).toEqual([]);
        expect(
            of(journal, 'deal.update').filter(([, key]) =>
                String(key).startsWith('xo2_close_'),
            ),
        ).toEqual([]);
        expect(journal).toContainEqual([
            'deal.set',
            'new_cold_deal_7',
            expect.objectContaining({
                ASSIGNED_BY_ID: '448',
                UF_CRM_TO_BASE_SALES: '500',
            }),
        ]);
    });

    it('ответственный основной не работает, force=Y — клиента забирают, как у уволенного', async () => {
        const { handler, journal } = makeHandler(
            world(),
            undefined,
            undefined,
            [448],
        );
        await handler.handleHooks('d.b24.ru', {
            h1: {
                ...hook(
                    EnumColdCallEntityType.COMPANY,
                    '7',
                    EnumColdCallForce.Y,
                ),
                busy: 'assign',
            },
        });

        expect(of(journal, 'task.add')[0][2]).toMatchObject({
            RESPONSIBLE_ID: 447,
        });
        expect(of(journal, 'task.complete').map(([, , id]) => id)).toEqual([
            31,
        ]);
    });

    it('обход завершает запуск: повтор, принятый пока шёл первый, не выполняется и не забирает клиента', async () => {
        const { handler, journal } = makeHandler(world());
        const now = Date.now();
        const launched = (id: string, acceptedAt: number): IColdCallData => ({
            ...hook(EnumColdCallEntityType.COMPANY, '7', EnumColdCallForce.Y),
            busy: 'skip',
            launch: { id, acceptedAt },
        });

        await handler.handleHooks('d.b24.ru', {
            h1: launched('L1', now - 60_000),
        });
        const from = journal.length;
        // Повтор без busy в запросе — поле карточки уже очищено первым окном.
        await handler.handleHooks('d.b24.ru', {
            h2: {
                ...hook(
                    EnumColdCallEntityType.COMPANY,
                    '7',
                    EnumColdCallForce.Y,
                ),
                launch: { id: 'L2', acceptedAt: now - 30_000 },
            },
        });
        const second = journal.slice(from);

        expect(of(second, 'task.add')).toEqual([]);
        expect(of(second, 'task.complete')).toEqual([]);
        expect(JSON.stringify(of(second, 'timeline.add'))).toContain(
            XO_LAUNCH_REPEAT_NOTE,
        );
    });
});
