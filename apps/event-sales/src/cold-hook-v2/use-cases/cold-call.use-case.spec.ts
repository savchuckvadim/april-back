import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { SalesBatchGroupBuffer as ColdHookBatchGroupBuffer } from '../../shared/batch';
import {
    EnumColdCallEntityType,
    EnumColdCallForce,
    EnumColdCallIsTmc,
} from '../dto/cold.dto';
import { ResolvedColdTarget } from '../services/target/cold-target.types';
import { ColdCallV2UseCase } from './cold-call.use-case';

/**
 * Создание холодной работы (шаг 6 плана v2): корень-компания — команды как
 * v1 плюс ссылка ХО-сделки на основную; корень-сделка — без COMPANY_ID, с
 * контактом/лидом входной, задача и KPI-строки привязаны через сделки.
 */
type Row = Record<string, unknown>;

const stage = (code: string, bitrixId: string) => ({ code, bitrixId });
const CATEGORIES = [
    {
        bitrixId: '17',
        code: 'sales_base',
        stages: [stage('sales_cold', 'PREPARATION')],
    },
    { bitrixId: '32', code: 'sales_xo', stages: [stage('cold_plan', 'PLAN')] },
];

const list = (type: string): IPBXList =>
    ({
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
            {
                type: 'crm',
                code: `sales_${type}_crm_company`,
                name: 'Компания',
                title: 'Компания',
                bitrixId: 'PROPERTY_COMPANY',
                bitrixCamelId: 'PROPERTY_COMPANY',
                items: [],
            },
        ],
    }) as unknown as IPBXList;

const portal = {
    getTimezone: () => 'Europe/Moscow',
    getSalesTaskGroupId: () => 41,
    getDealCategoryByCode: (code: string) =>
        CATEGORIES.find(c => c.code === code),
    getDealCategories: () => CATEGORIES,
    getEntityFieldByCode: (_entity: string, code: string) =>
        code === 'to_base_sales'
            ? { bitrixId: 'TO_BASE_SALES', items: [] }
            : undefined,
    getListByCode: (code: string) =>
        list(code === 'sales_kpi' ? 'kpi' : 'history'),
} as unknown as PortalModel;

/** Элемент KPI/истории — то, что тест читает из lists.element.add. */
interface ListItemDto {
    ELEMENT_CODE: string;
    FIELDS: Record<string, Record<string, string>>;
}

const makeBitrix = () => {
    const fns = {
        companyUpdate: jest.fn<void, [string, string, Row]>(),
        dealSet: jest.fn<void, [string, Row]>(),
        dealUpdate: jest.fn<void, [string, number, Row]>(),
        taskAdd: jest.fn<void, [string, Row & { UF_CRM_TASK: string[] }]>(),
        listAdd: jest.fn<void, [string, ListItemDto]>(),
    };
    const bitrix = {
        batch: {
            company: { update: fns.companyUpdate },
            deal: { set: fns.dealSet, update: fns.dealUpdate },
            task: { add: fns.taskAdd },
            listItem: { add: fns.listAdd },
        },
    } as unknown as BitrixService;
    return { bitrix, ...fns };
};

/** Буфер: копит замыкания, endGroup исполняет их (как реальный, без HTTP). */
const makeBuffer = () => {
    const queued: Array<() => void> = [];
    return {
        queue: (fn: () => void) => queued.push(fn),
        endGroup: () => {
            queued.forEach(fn => fn());
            queued.length = 0;
            return Promise.resolve();
        },
    } as unknown as ColdHookBatchGroupBuffer;
};

const hook = (entityType: EnumColdCallEntityType, entityId: string) => ({
    entityType,
    entityId,
    responsible: '447',
    created: '1',
    deadline: '05.09.2026 11:00:00',
    name: 'ООО Ромашка',
    isTmc: EnumColdCallIsTmc.N,
    force: EnumColdCallForce.N,
    busyMode: null,
});

const companyTarget: ResolvedColdTarget = {
    hookKey: 'h1',
    hook: hook(EnumColdCallEntityType.COMPANY, '7'),
    kind: 'company',
    company: { ID: '7' } as never,
    companyId: 7,
    entryDeal: null,
    rootDealId: null,
};

const ENTRY: Row = {
    ID: '600',
    CATEGORY_ID: '48',
    COMPANY_ID: '',
    CONTACT_ID: '9',
    LEAD_ID: '12',
};
const dealTarget: ResolvedColdTarget = {
    hookKey: 'h2',
    hook: hook(EnumColdCallEntityType.DEAL, '600'),
    kind: 'deal',
    company: null,
    companyId: null,
    entryDeal: ENTRY as never,
    rootDealId: null,
};

const run = async (target: ResolvedColdTarget, baseDeal: IBXDeal | null) => {
    const fake = makeBitrix();
    await new ColdCallV2UseCase(portal, fake.bitrix).flow(
        target,
        baseDeal,
        null,
        makeBuffer(),
    );
    return fake;
};

describe('ColdCallV2UseCase — корень компания', () => {
    it('владелец-компания обновляется, основная — update с COMPANY_ID, ХО — set со ссылкой на основную', async () => {
        const fake = await run(companyTarget, { ID: '500' } as never);
        expect(fake.companyUpdate).toHaveBeenCalledWith(
            'xo_hook_update_event_entity_company_7',
            '7',
            expect.any(Object),
        );
        expect(fake.dealUpdate).toHaveBeenCalledWith(
            'update_base_deal_500',
            500,
            expect.objectContaining({
                CATEGORY_ID: '17',
                STAGE_ID: 'C17:PREPARATION',
                COMPANY_ID: '7',
                ASSIGNED_BY_ID: '447',
            }),
        );
        expect(fake.dealSet).toHaveBeenCalledWith(
            'new_cold_deal_7',
            expect.objectContaining({
                CATEGORY_ID: '32',
                STAGE_ID: 'C32:PLAN',
                COMPANY_ID: '7',
                UF_CRM_TO_BASE_SALES: '500',
            }),
        );
        expect(fake.dealSet.mock.calls[0][1]).not.toHaveProperty('CONTACT_ID');
    });

    it('задача — к компании и основной (без ХО-сделки), KPI-строки — к обеим сделкам', async () => {
        const fake = await run(companyTarget, { ID: '500' } as never);
        expect(fake.taskAdd).toHaveBeenCalledWith(
            'bx_task_add_7',
            expect.objectContaining({
                UF_CRM_TASK: ['CO_7', 'D_500'],
                GROUP_ID: 41,
                RESPONSIBLE_ID: 447,
            }),
        );
        expect(fake.listAdd).toHaveBeenCalledTimes(2);
        const [, dto] = fake.listAdd.mock.calls[0];
        expect(dto.FIELDS.PROPERTY_CRM).toEqual({
            n0: 'CO_7',
            n1: 'D_500',
            n2: 'D_$result[new_cold_deal_7]',
        });
        expect(dto.FIELDS.PROPERTY_COMPANY).toEqual({ n0: 'CO_7' });
    });

    it('основной нет — создаётся новая, ХО ссылается на $result', async () => {
        const fake = await run(companyTarget, null);
        expect(fake.dealSet).toHaveBeenCalledWith(
            'new_base_deal_7',
            expect.objectContaining({ CATEGORY_ID: '17', COMPANY_ID: '7' }),
        );
        expect(fake.dealSet).toHaveBeenCalledWith(
            'new_cold_deal_7',
            expect.objectContaining({
                UF_CRM_TO_BASE_SALES: '$result[new_base_deal_7]',
            }),
        );
    });
});

describe('ColdCallV2UseCase — корень сделка без компании', () => {
    it('владельца-компании нет, сделки без COMPANY_ID, с контактом и лидом входной', async () => {
        const fake = await run(dealTarget, null);
        expect(fake.companyUpdate).not.toHaveBeenCalled();
        expect(fake.dealSet).toHaveBeenCalledWith(
            'new_base_deal_deal_600',
            expect.objectContaining({
                CATEGORY_ID: '17',
                CONTACT_ID: '9',
                LEAD_ID: '12',
                ASSIGNED_BY_ID: '447',
            }),
        );
        expect(fake.dealSet).toHaveBeenCalledWith(
            'new_cold_deal_deal_600',
            expect.objectContaining({
                CATEGORY_ID: '32',
                CONTACT_ID: '9',
                LEAD_ID: '12',
                UF_CRM_TO_BASE_SALES: '$result[new_base_deal_deal_600]',
            }),
        );
        for (const [, payload] of fake.dealSet.mock.calls) {
            expect(payload).not.toHaveProperty('COMPANY_ID');
        }
    });

    it('задача — к основной и лиду (без ХО-сделки), KPI — без компании', async () => {
        const fake = await run(dealTarget, null);
        expect(fake.taskAdd).toHaveBeenCalledWith(
            'bx_task_add_deal_600',
            expect.objectContaining({
                UF_CRM_TASK: ['D_$result[new_base_deal_deal_600]', 'L_12'],
            }),
        );
        const [, dto] = fake.listAdd.mock.calls[0];
        expect(dto.FIELDS.PROPERTY_CRM).toEqual({
            n0: 'D_$result[new_base_deal_deal_600]',
            n1: 'D_$result[new_cold_deal_deal_600]',
            n2: 'L_12',
        });
        expect(dto.FIELDS).not.toHaveProperty('PROPERTY_COMPANY');
        expect(dto.ELEMENT_CODE.startsWith('kpi_deal_600_')).toBe(true);
    });

    it('сохранённая корневая основная обновляется без перезаписи её связей', async () => {
        const fake = await run({ ...dealTarget, rootDealId: 77 }, {
            ID: '77',
        } as never);
        expect(fake.dealUpdate).toHaveBeenCalledWith(
            'update_base_deal_77',
            77,
            expect.objectContaining({ STAGE_ID: 'C17:PREPARATION' }),
        );
        const [, , payload] = fake.dealUpdate.mock.calls[0];
        expect(payload).not.toHaveProperty('CONTACT_ID');
        expect(payload).not.toHaveProperty('COMPANY_ID');
        expect(fake.dealSet).toHaveBeenCalledWith(
            'new_cold_deal_deal_600',
            expect.objectContaining({ UF_CRM_TO_BASE_SALES: '77' }),
        );
    });
});

describe('ColdCallV2UseCase — адресный ХО везде', () => {
    /** Портал с полями принятия: таймер и «Кто принял» на сделке. */
    const acceptPortal = (categories: typeof CATEGORIES) =>
        ({
            ...(portal as unknown as Record<string, unknown>),
            getDealCategoryByCode: (code: string) =>
                categories.find(c => c.code === code),
            getDealCategories: () => categories,
            getEntityFieldByCode: (_entity: string, code: string) =>
                ({
                    to_base_sales: { bitrixId: 'TO_BASE_SALES', items: [] },
                    op_lead_assigned_at: {
                        bitrixId: 'OP_LEAD_ASSIGNED_AT',
                        items: [],
                    },
                    op_lead_accepted_by: {
                        bitrixId: 'OP_LEAD_ACCEPTED_BY',
                        items: [],
                    },
                    manager_op: { bitrixId: 'MANAGER_OP', items: [] },
                })[code],
            getFieldBitrixId: (field: { bitrixId: string }) =>
                `UF_CRM_${field.bitrixId}`,
        }) as unknown as PortalModel;

    const runWith = async (
        portalModel: PortalModel,
        target: ResolvedColdTarget,
        baseDeal: IBXDeal | null,
    ) => {
        const fake = makeBitrix();
        await new ColdCallV2UseCase(portalModel, fake.bitrix).flow(
            target,
            baseDeal,
            null,
            makeBuffer(),
        );
        return fake;
    };

    it('компания-владелец получает нового ответственного', async () => {
        const fake = await run(companyTarget, { ID: '500' } as never);
        expect(fake.companyUpdate).toHaveBeenCalledWith(
            'xo_hook_update_event_entity_company_7',
            '7',
            expect.objectContaining({ ASSIGNED_BY_ID: '447' }),
        );
    });

    it('xo_start_company_follows_responsible выкл — компания остаётся у прежнего ответственного, основная уходит обзвону', async () => {
        const fake = makeBitrix();
        await new ColdCallV2UseCase(portal, fake.bitrix, true, false).flow(
            companyTarget,
            { ID: '500' } as never,
            null,
            makeBuffer(),
        );
        const [, , companyFields] = fake.companyUpdate.mock.calls[0];
        expect(companyFields).not.toHaveProperty('ASSIGNED_BY_ID');
        expect(fake.dealUpdate).toHaveBeenCalledWith(
            expect.any(String),
            expect.anything(),
            expect.objectContaining({ ASSIGNED_BY_ID: '447' }),
        );
    });

    it('основная без таймера всё равно принимается: таймер снят, «Кто принял» записан', async () => {
        const fake = await runWith(acceptPortal(CATEGORIES), companyTarget, {
            ID: '500',
        } as never);
        expect(fake.dealUpdate).toHaveBeenCalledWith(
            'update_base_deal_500',
            500,
            expect.objectContaining({
                ASSIGNED_BY_ID: '447',
                STAGE_ID: 'C17:PREPARATION',
                UF_CRM_OP_LEAD_ASSIGNED_AT: '',
                UF_CRM_OP_LEAD_ACCEPTED_BY: 447,
            }),
        );
    });

    it('стадия «Холодные» не сопоставлена — основная всё равно уходит новому ответственному, без смены стадии', async () => {
        const noCold = [
            { ...CATEGORIES[0], stages: [stage('sales_warm', 'WARM')] },
            CATEGORIES[1],
        ];
        const fake = await runWith(acceptPortal(noCold), companyTarget, {
            ID: '500',
        } as never);
        const [key, id, payload] = fake.dealUpdate.mock.calls[0];
        expect([key, id]).toEqual(['update_base_deal_500', 500]);
        expect(payload).toMatchObject({
            ASSIGNED_BY_ID: '447',
            UF_CRM_OP_LEAD_ACCEPTED_BY: 447,
        });
        expect(payload).not.toHaveProperty('STAGE_ID');
        expect(payload).not.toHaveProperty('CATEGORY_ID');
        expect(fake.dealSet).toHaveBeenCalledWith(
            'new_cold_deal_7',
            expect.objectContaining({ UF_CRM_TO_BASE_SALES: '500' }),
        );
    });

    it('стадия не сопоставлена и основной нет — новая не создаётся и ссылок на неё нигде нет', async () => {
        const noCold = [
            { ...CATEGORIES[0], stages: [stage('sales_warm', 'WARM')] },
            CATEGORIES[1],
        ];
        const fake = await runWith(acceptPortal(noCold), companyTarget, null);
        expect(fake.dealSet.mock.calls.map(([key]) => key)).toEqual([
            'new_cold_deal_7',
        ]);
        expect(fake.dealSet.mock.calls[0][1]).not.toHaveProperty(
            'UF_CRM_TO_BASE_SALES',
        );
        const [, task] = fake.taskAdd.mock.calls[0];
        expect(task.UF_CRM_TASK).toEqual([
            'CO_7',
            'D_$result[new_cold_deal_7]',
        ]);
        const [, dto] = fake.listAdd.mock.calls[0];
        expect(Object.values(dto.FIELDS.PROPERTY_CRM)).toEqual([
            'CO_7',
            'D_$result[new_cold_deal_7]',
        ]);
    });

    it('менеджер по продажам = новый ответственный на основной (update и set) и компании', async () => {
        const updated = await runWith(acceptPortal(CATEGORIES), companyTarget, {
            ID: '500',
        } as never);
        expect(updated.dealUpdate.mock.calls[0][2]).toMatchObject({
            UF_CRM_MANAGER_OP: 447,
        });
        // Компанию пишет EventEntityModel — тот же сотрудник, без дубля.
        expect(updated.companyUpdate.mock.calls[0][2]).toMatchObject({
            ASSIGNED_BY_ID: '447',
            UF_CRM_MANAGER_OP: '447',
        });

        // Новая основная: модель полей не отдаёт — менеджер ставится явно.
        const created = await runWith(
            acceptPortal(CATEGORIES),
            companyTarget,
            null,
        );
        const [key, payload] = created.dealSet.mock.calls[0];
        expect(key).toBe('new_base_deal_7');
        expect(payload).toMatchObject({
            ASSIGNED_BY_ID: '447',
            UF_CRM_MANAGER_OP: 447,
        });
    });
});
