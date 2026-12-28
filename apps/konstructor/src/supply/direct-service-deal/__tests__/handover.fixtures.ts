import { Logger } from '@nestjs/common';
import type { BitrixService, IBXDeal } from '@lib/bitrix';
import type {
    IField,
    IPortal,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PortalDealServiceStageCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { SupplyDealFlowService } from '../../init-deal/services/supply-deal-flow.service';
import { InitSupplyFlow } from '../../init-supply/dto/init-supply.dto';
import type { SupplyReportDto } from '../../init-supply/dto/supply-fields/supply-fields.dto';
import type { DirectServiceDealDto } from '../dto/direct-service-deal.dto';
import type { HandoverContext } from '../lib/handover-context';
import { HandoverSteps } from '../lib/handover-steps';

export const DOMAIN = 'gsr.bitrix24.ru';
export const SOURCE_DEAL_ID = 100;
export const SERVICE_DEAL_ID = 200;
export const COMPANY_ID = 555;
export const MANAGER_OS_ID = 77;
export const OPERATION_ID = '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10';

/** Поле сделки портала: имя в Битриксе — код большими буквами. */
export const portalField = (
    code: string,
    type: string,
    items: { code: string; bitrixId: number }[] = [],
): IField =>
    ({ code, type, bitrixId: code.toUpperCase(), items }) as unknown as IField;

export const PORTAL_FIELDS: IField[] = [
    portalField('contract_end', 'date'),
    portalField('supply_date', 'date'),
    portalField('garant_client_email', 'string'),
    portalField('service_email_complect', 'string'),
    portalField('manager_os', 'employee'),
    portalField('manager_op', 'employee'),
    portalField('to_sale_deal', 'crm'),
    portalField('rpa_arm_complect_id', 'multiple'),
    portalField('rpa_arm_client_id', 'string'),
    portalField('current_contract', 'file'),
    portalField('current_invoice', 'file'),
    portalField('current_suply', 'file'),
    portalField('situation_comments', 'string'),
    portalField('sale_date', 'date'),
    portalField('invoice_number', 'string'),
    portalField('finance', 'enumeration', [
        { code: 'yes', bitrixId: 11 },
        { code: 'no', bitrixId: 12 },
    ]),
    portalField('invoice_result', 'enumeration', [
        { code: 'in_work', bitrixId: 21 },
    ]),
];

const STAGES = [
    PortalDealServiceStageCodeEnum.in_work,
    PortalDealServiceStageCodeEnum.reg_one,
    PortalDealServiceStageCodeEnum.reg_two_weeks,
].map(code => ({ code, bitrixId: code.replace('service_', '').toUpperCase() }));

export const makePortalModel = (
    options: { fields?: IField[]; withService?: boolean } = {},
): PortalModel =>
    new PortalModel(
        {
            deals: [
                {
                    bitrixfields: options.fields ?? PORTAL_FIELDS,
                    categories:
                        options.withService === false
                            ? []
                            : [
                                  {
                                      code: 'service_base',
                                      bitrixId: '5',
                                      stages: STAGES,
                                  },
                              ],
                },
            ],
            company: { bitrixfields: [] },
            smarts: [],
            measures: [],
        } as unknown as IPortal,
        undefined as never,
    );

/** Поля портала без перечисленных кодов. */
export const fieldsWithout = (...codes: string[]): IField[] =>
    PORTAL_FIELDS.filter(field => !codes.includes(field.code));

export const sourceDeal = (over: Record<string, unknown> = {}): IBXDeal =>
    ({
        ID: SOURCE_DEAL_ID,
        TITLE: 'ООО Ромашка',
        COMPANY_ID: String(COMPANY_ID),
        CATEGORY_ID: '0',
        ASSIGNED_BY_ID: '15',
        UF_CRM_NOTE: 'из сделки продажи',
        ...over,
    }) as unknown as IBXDeal;

export const makeBitrix = () => {
    const deal = {
        get: jest.fn().mockResolvedValue({ result: sourceDeal() }),
        set: jest.fn().mockResolvedValue({ result: SERVICE_DEAL_ID }),
        update: jest.fn().mockResolvedValue({ result: true }),
        getList: jest.fn().mockResolvedValue({ result: [] }),
        getFieldsList: jest.fn().mockResolvedValue({ result: [] }),
    };
    const company = {
        get: jest.fn().mockResolvedValue({
            result: {
                ID: COMPANY_ID,
                TITLE: 'ООО Ромашка',
                UF_CRM_USER_CARDNUM: '61-000-001',
            },
        }),
        update: jest.fn().mockResolvedValue({ result: true }),
    };
    const contact = { update: jest.fn().mockResolvedValue({ result: true }) };
    const timeline = {
        addTimelineComment: jest.fn().mockResolvedValue({ result: 1 }),
    };
    const call = jest.fn().mockResolvedValue({
        result: [{ ID: 1, PRODUCT_NAME: 'Гарант' }],
    });
    const bitrix = {
        deal,
        company,
        contact,
        timeline,
        api: { call },
    } as unknown as BitrixService;
    return { bitrix, deal, company, contact, timeline, call };
};

export const formItem = (over: Record<string, unknown>): SupplyReportDto =>
    ({ name: String(over.code), ...over }) as unknown as SupplyReportDto;

/** Поле сделки с экрана отчёта, как его шлёт конструктор. */
export const dealItem = (code: string, current: unknown) => ({
    [code]: { field: { code }, current },
});

export const makeDto = (
    over: Partial<DirectServiceDealDto> = {},
): DirectServiceDealDto =>
    ({
        domain: DOMAIN,
        dealId: SOURCE_DEAL_ID,
        companyId: COMPANY_ID,
        userId: 447,
        flow: InitSupplyFlow.SUPPLY,
        managerOsId: MANAGER_OS_ID,
        operationId: OPERATION_ID,
        clientArmId: '61-000-002',
        complectArmIds: ['7001', '7002'],
        supplyReport: [],
        variants: [],
        file: '',
        files: [],
        ...over,
    }) as unknown as DirectServiceDealDto;

export const makeSteps = (): HandoverSteps => {
    const logger = new Logger('test');
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    return new HandoverSteps(logger, 'портал, сделка');
};

export const makeContext = (
    over: Partial<HandoverContext> = {},
): HandoverContext => {
    const bitrix = over.bitrix ?? makeBitrix().bitrix;
    const portalModel = over.portalModel ?? makePortalModel();
    return {
        dto: makeDto(),
        sourceDealId: SOURCE_DEAL_ID,
        sourceDeal: sourceDeal(),
        companyId: COMPANY_ID,
        contactIds: [11, 12],
        registrationList: '61-000-002',
        armIds: ['7001', '7002'],
        isDealOnlyLink: false,
        steps: makeSteps(),
        supplyFlow: new SupplyDealFlowService(bitrix, portalModel),
        ...over,
        bitrix,
        portalModel,
    };
};
