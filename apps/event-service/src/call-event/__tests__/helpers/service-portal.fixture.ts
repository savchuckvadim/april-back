import {
    PBX_SERVICE_MONTH_SMART_NAME,
    PbxServiceMonthFieldCode,
} from '@lib/portal-lib/pbx';
import { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { TelegramService } from '@lib/telegram/telegram.service';
import { orkHistoryList } from '../../../ork-history/__tests__/ork-history.fixture';
import { ServiceCompanyFieldCode } from '../../types/service-company-field.enum';
import {
    CallEventContext,
    createCallEventContext,
} from '../../lib/call-event.context';
import { CallingEventDto } from '../../dto/calling-event.dto';
import { callEvent, callingEventDto, DOMAIN } from './call-event.fixture';

export const SMART_ENTITY_TYPE_ID = 1038;
export const SERVICE_CATEGORY_ID = 7;
/** Номер варианта «Конкурент» в поле сделки. */
export const CONCURENT_ID = 501;

const field = (
    code: string,
    items: { bitrixId: number; name: string }[] = [],
) => ({
    code,
    bitrixId: code.toUpperCase(),
    items,
});

/** Имя поля карточки месяца в поддельном портале. */
export const monthField = (
    code: keyof typeof PbxServiceMonthFieldCode,
): string => `ufMonth_${PbxServiceMonthFieldCode[code]}`;

/** Имя пользовательского поля компании, сделки или контакта. */
export const ufName = (code: string): string => `UF_CRM_${code.toUpperCase()}`;

const portalData = (domain: string) => ({
    domain,
    callingGroups: [] as { group: string; bitrixId: number }[],
    lists: [orkHistoryList()],
    company: {
        bitrixfields: Object.values(ServiceCompanyFieldCode).map(code =>
            field(code),
        ),
    },
    contact: { bitrixfields: [] },
    deals: [
        {
            bitrixfields: [
                field('op_concurents', [
                    { bitrixId: CONCURENT_ID, name: 'Другая система' },
                ]),
                field('contract_end'),
            ],
            categories: [
                { code: 'service_base', bitrixId: SERVICE_CATEGORY_ID },
            ],
        },
    ],
    smarts: [
        {
            type: 'base_report',
            name: PBX_SERVICE_MONTH_SMART_NAME,
            entityTypeId: SMART_ENTITY_TYPE_ID,
            fields: Object.values(PbxServiceMonthFieldCode).map(code => ({
                code,
                bitrixId: `UfMonth_${code}`,
                items: [],
            })),
        },
    ],
});

type PortalData = ReturnType<typeof portalData>;

/** Настоящая модель портала на вымышленных данных. */
export const portalModel = (
    overrides: Partial<PortalData> = {},
    domain = DOMAIN,
): PortalModel =>
    new PortalModel(
        { ...portalData(domain), ...overrides } as unknown as IPortal,
        {} as TelegramService,
    );

/** Разобранное событие для проверки чистых функций. */
export const eventContext = (
    dto: CallingEventDto = callingEventDto(),
    portal: PortalModel = portalModel(),
): CallEventContext => createCallEventContext(callEvent(dto), portal);
