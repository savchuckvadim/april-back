import { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PortalDealServiceStageCodeEnum as Stage } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { TelegramService } from '@lib/telegram/telegram.service';

export const DOMAIN = 'service-test.bitrix24.ru';
export const FUNNEL_ID = '18';
export const ACT_ENTITY_TYPE_ID = 1052;
/** Поля сделки с датами договора на поддельном портале. */
export const CONTRACT = {
    start: 'UF_CRM_CONTRACT_START',
    end: 'UF_CRM_CONTRACT_END',
} as const;

/** Номера стадий, как их хранит база: без номера воронки. */
const STAGE_IDS: Record<Stage, string> = {
    [Stage.new]: 'NEW',
    [Stage.supply]: 'SUPPLY',
    [Stage.first_edu]: 'COLD',
    [Stage.in_work]: 'WARM',
    [Stage.reg_six]: 'PRESENTATION',
    [Stage.reg_three]: 'DOCUMENT_SEND',
    [Stage.reg_one]: 'IN_PROSRESS',
    [Stage.reg_two_weeks]: 'MONEY_AWAIT',
    [Stage.reg_in_proccess]: 'SUPPLY_INIT',
    [Stage.success]: 'WON',
    [Stage.fail]: 'LOSE',
    [Stage.double]: 'APOLOGY',
};

/** Полный номер стадии на поддельном портале. */
export const stageId = (code: Stage): string =>
    `C${FUNNEL_ID}:${STAGE_IDS[code]}`;

const portalData = () => ({
    domain: DOMAIN,
    deals: [
        {
            bitrixfields: [
                { code: 'contract_start', bitrixId: 'CONTRACT_START' },
                { code: 'contract_end', bitrixId: 'CONTRACT_END' },
            ],
            categories: [
                {
                    code: 'service_base',
                    bitrixId: FUNNEL_ID,
                    stages: Object.entries(STAGE_IDS).map(([code, id]) => ({
                        code,
                        bitrixId: id,
                    })),
                },
            ],
        },
    ],
    smarts: [
        {
            type: 'service_act',
            entityTypeId: ACT_ENTITY_TYPE_ID,
            crm: 'T41c_',
        },
    ],
});

type PortalData = ReturnType<typeof portalData>;

/** Настоящая модель портала с воронкой «Сервис» на вымышленных данных. */
export const servicePortal = (
    overrides: Partial<PortalData> = {},
): PortalModel =>
    new PortalModel(
        { ...portalData(), ...overrides } as unknown as IPortal,
        {} as TelegramService,
    );
