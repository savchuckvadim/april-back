import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';

/** Список «ОП KPI» / «ОП История» портала — поля, по которым пишут строки. */
export const makeSalesList = (type: 'kpi' | 'history'): IPBXList =>
    ({
        type,
        group: 'sales',
        bitrixId: type === 'kpi' ? 75 : 77,
        bitrixfields: [
            {
                code: `sales_${type}_event_title`,
                bitrixId: 'PROPERTY_1',
                bitrixCamelId: 'PROPERTY_1',
            },
            {
                code: `sales_${type}_event_date`,
                bitrixId: 'PROPERTY_2',
                bitrixCamelId: 'PROPERTY_2',
            },
            {
                code: `sales_${type}_event_type`,
                bitrixId: 'PROPERTY_3',
                bitrixCamelId: 'PROPERTY_3',
                items: [
                    { code: 'xo', bitrixId: 11 },
                    { code: 'call', bitrixId: 12 },
                    { code: 'presentation_uniq', bitrixId: 13 },
                ],
            },
            {
                code: `sales_${type}_event_action`,
                bitrixId: 'PROPERTY_4',
                bitrixCamelId: 'PROPERTY_4',
                items: [
                    { code: 'done', bitrixId: 21 },
                    { code: 'plan', bitrixId: 22 },
                ],
            },
            {
                code: `sales_${type}_crm`,
                bitrixId: 'PROPERTY_5',
                bitrixCamelId: 'PROPERTY_5',
            },
            {
                code: `sales_${type}_manager_comment`,
                bitrixId: 'PROPERTY_6',
                bitrixCamelId: 'PROPERTY_6',
            },
        ],
    }) as unknown as IPBXList;

/** Портал с обоими списками отчётности ОП. */
export const makeSalesListsPortal = (
    lists: IPBXList[] = [makeSalesList('kpi'), makeSalesList('history')],
): PortalModel =>
    ({
        getTimezone: () => 'Europe/Moscow',
        getListByCode: (code: string) =>
            lists.find(list => `${list.group}_${list.type}` === code),
        getIdByCodeFieldList: (list: IPBXList, code: string) =>
            list.bitrixfields?.find(
                field => field.code === `${list.group}_${list.type}_${code}`,
            ),
        getEntityFieldByCode: () => undefined,
    }) as unknown as PortalModel;
