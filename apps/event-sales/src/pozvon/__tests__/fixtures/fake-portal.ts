import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { PozvonSmartSpec } from '../../lib/pozvon-tail-smarts';

/** Группа задач обзвона на тестовом портале. */
export const CALL_GROUP_ID = 41;

const stage = (code: string, bitrixId: string) => ({ code, bitrixId });

/** Воронки спутников «как на gsr»: рабочая стадия и стадия закрытия. */
const SATELLITES = [
    {
        code: PbxDealCategoryCodeEnum.sales_xo,
        bitrixId: '99',
        title: 'ОП Холодные',
        stages: [stage('xo_plan', 'PLAN'), stage('xo_noresult', 'APOLOGY')],
    },
    {
        code: PbxDealCategoryCodeEnum.sales_presentation,
        bitrixId: '101',
        title: 'ОП Презентации',
        stages: [
            stage('spres_plan', 'PLAN'),
            stage('spres_noresult', 'APOLOGY'),
        ],
    },
    {
        code: PbxDealCategoryCodeEnum.tmc_base,
        bitrixId: '103',
        title: 'ТМЦ Основная',
        stages: [stage('tmc_plan', 'PLAN'), stage('tmc_noresult', 'APOLOGY')],
    },
];

/** Слепок портала: воронка «ОП Основная» C97, «Дубль», спутники, поля. */
export const fakePortal = (over?: {
    stages?: Array<{ code: string; bitrixId: string }>;
    /** Код поля → bitrixId (UF-ключ получится `UF_CRM_<bitrixId>`). */
    fields?: Record<string, string>;
}): PortalModel => {
    const fields = over?.fields ?? {
        op_pozvon_last_at: 'POZVON_AT',
        op_pozvon_count: 'POZVON_N',
        op_pozvon_queued_at: 'POZVON_Q',
        call_next_date: 'CALL_NEXT_DATE',
    };
    const categories = [
        {
            code: PbxDealCategoryCodeEnum.sales_base,
            bitrixId: '97',
            title: 'ОП Основная',
            stages: over?.stages ?? [
                stage('sales_duplicate', 'DUPLICATE'),
                stage('sales_double', 'APOLOGY'),
            ],
        },
        ...SATELLITES,
    ];
    return {
        getDealCategories: () => categories,
        getDealCategoryByCode: (code: string) =>
            categories.find(category => String(category.code) === code),
        getEntityFieldByCode: (_entity: string, code: string) =>
            fields[code] ? { bitrixId: fields[code] } : undefined,
        getSalesTaskGroupId: () => CALL_GROUP_ID,
        getTimezone: () => 'Europe/Moscow',
    } as unknown as PortalModel;
};

/** Смарты тестового портала: «Презентации» 1074 и «Звонки по решению» 1070. */
export const PRES_SMART: PozvonSmartSpec = {
    smart: 'pres',
    entityTypeId: 1074,
    openStageIds: ['DT1074_39:PLAN', 'DT1074_39:PENDING'],
    closeStageId: 'DT1074_39:NORESULT',
    companyKey: 'ufCrm8PresCompany',
    dealKeys: ['ufCrm8PresBaseDeal', 'ufCrm8PresDeal', 'ufCrm8PresTmcDeal'],
};
export const ZPR_SMART: PozvonSmartSpec = {
    smart: 'zpr',
    entityTypeId: 1070,
    openStageIds: ['DT1070_37:PLAN'],
    closeStageId: 'DT1070_37:FAIL',
    companyKey: 'ufCrm7ZprCompany',
    dealKeys: ['ufCrm7ZprBaseDeal', 'ufCrm7ZprPresDeal'],
};
