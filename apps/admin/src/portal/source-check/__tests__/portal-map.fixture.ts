import type { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';

const field = (code: string, bitrixId: string) => ({
    code,
    bitrixId,
    type: 'string',
    items: [{ code: `${code}_yes`, bitrixId: 45 }],
});

/** Карта портала со всеми разделами, которые сверяются. */
export const portalMap = (over: Partial<Record<keyof IPortal, unknown>> = {}) =>
    ({
        domain: 'april-dev.bitrix24.ru',
        key: 'rest/1/abc',
        C_REST_WEB_HOOK_URL: 'rest/1/abc',
        deals: [
            {
                code: 'sales_base',
                bitrixfields: [field('op_history', 'OP_HISTORY')],
                categories: [
                    {
                        code: 'sales_base',
                        bitrixId: '34',
                        stages: [{ code: 'sales_new', bitrixId: 'NEW' }],
                    },
                ],
            },
        ],
        company: { bitrixfields: [field('op_inn', '1687967605')] },
        smarts: [
            {
                type: 'zpr',
                group: 'sales',
                entityTypeId: 158,
                crmId: 41,
                is_active: 1,
                bitrixfields: [],
                categories: [],
            },
        ],
        rpas: [{ code: 'supply', bitrixId: 7, bitrixfields: [] }],
        bitrixLists: [
            { type: 'kpi', group: 'sales', bitrixId: 86, bitrixfields: [] },
        ],
        measures: [{ bitrixId: '9', measure: { code: 'month' } }],
        bx_rq: [{ code: 'org', bitrix_id: 1, is_active: true }],
        departament: { group: 'sales', bitrixId: 5 },
        bitrixCallingTasksGroup: { group: 'sales', bitrixId: 41 },
        callingGroups: [{ group: 'sales', bitrixId: 41 }],
        ...over,
    }) as unknown as IPortal;
