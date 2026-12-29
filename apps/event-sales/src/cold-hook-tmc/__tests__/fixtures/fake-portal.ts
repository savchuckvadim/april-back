import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { TMC_COLD_FIELD_CODES } from '../../lib/tmc-cold-fields';

const stage = (code: string, bitrixId: string) => ({ code, bitrixId });

export const TMC_CATEGORY = {
    bitrixId: '103',
    code: PbxDealCategoryCodeEnum.tmc_base,
    title: 'ТМЦ',
    stages: [
        stage('sales_tmc_new', 'NEW'),
        stage('sales_tmc_pending', 'PENDING'),
        stage('sales_tmc_noresult', 'APOLOGY'),
    ],
};

const SALES_CATEGORIES = [
    {
        bitrixId: '17',
        code: PbxDealCategoryCodeEnum.sales_base,
        title: 'ОП',
        stages: [
            stage('sales_cold', 'PREPARATION'),
            stage('sales_warm', 'WARM'),
            stage('sales_double', 'APOLOGY'),
        ],
    },
    {
        bitrixId: '48',
        code: PbxDealCategoryCodeEnum.sales_presentation,
        title: 'Презентации',
        stages: [stage('spres_plan', 'PLAN'), stage('spres_noresult', 'NO')],
    },
    {
        bitrixId: '32',
        code: PbxDealCategoryCodeEnum.sales_xo,
        title: 'ХО',
        stages: [stage('cold_plan', 'PLAN'), stage('cold_noresult', 'NO')],
    },
];

const SALES_FIELDS = [
    'to_base_sales',
    'to_xo_sales',
    'to_presentation_sales',
    'to_base_tmc',
    'call_next_date',
    'xo_date',
    'xo_name',
    'xo_responsible',
    'xo_created',
    'manager_op',
    'manager_tmc',
];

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

/** Портал «как gsr»: воронка ТМЦ 103 и поля «ОП ТМЦ ХО: …». */
export const fakePortal = (
    options: { withTmc?: boolean; withTmcFields?: boolean } = {},
): PortalModel => {
    const { withTmc = true, withTmcFields = true } = options;
    const categories = [
        ...SALES_CATEGORIES,
        ...(withTmc ? [TMC_CATEGORY] : []),
    ];
    const codes = new Set<string>([
        ...SALES_FIELDS,
        ...(withTmcFields ? Object.values(TMC_COLD_FIELD_CODES) : []),
    ]);
    return {
        getTimezone: () => 'Europe/Moscow',
        getPortal: () => ({ domain: 'd.b24.ru' }),
        getSalesTaskGroupId: () => 41,
        getDealCategoryByCode: (code: string) =>
            categories.find(category => String(category.code) === code),
        getDealCategories: () => categories,
        getEntityFieldByCode: (_entity: string, code: string) =>
            codes.has(code)
                ? { bitrixId: code.toUpperCase(), items: [] }
                : undefined,
        getFieldBitrixId: (field: { bitrixId: string }) =>
            `UF_CRM_${field.bitrixId}`,
        getListByCode: (code: string) =>
            list(code === 'sales_kpi' ? 'kpi' : 'history'),
    } as unknown as PortalModel;
};
