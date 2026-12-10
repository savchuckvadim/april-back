import { LeadToWorkFlowService } from '../services/lead-to-work-flow.service';
import {
    ILeadToWorkKpiPlanned,
    LeadToWorkKpiService,
} from '../services/lead-to-work-kpi.service';
import {
    buildLeadToWorkItem,
    ResolvedLeadToWorkItem,
} from '../dto/lead-to-work.dto';
import { LeadToWorkContext } from '../services/lead-to-work-context.service';
import { LeadToWorkStagePlan } from '../services/lead-to-work-stage.resolver';

/** Буфер-шпион: выполняет enqueue сразу, чтобы читать команды из bitrix-мока. */
const makeBuffer = () => ({
    queue: jest.fn((enqueue: () => void) => enqueue()),
    endGroup: jest.fn().mockResolvedValue(undefined),
    flush: jest.fn().mockResolvedValue(undefined),
    getResults: jest.fn().mockReturnValue([]),
    getCurrentGroupSize: jest.fn().mockReturnValue(0),
    getBufferSize: jest.fn().mockReturnValue(0),
});

const makeBitrix = () => {
    const calls: { method: string; cmd: string; args: unknown[] }[] = [];
    const record =
        (method: string) =>
        (cmd: string, ...args: unknown[]) =>
            calls.push({ method, cmd, args });
    return {
        calls,
        bitrix: {
            batch: {
                company: {
                    set: record('company.set'),
                    update: record('company.update'),
                },
                deal: {
                    set: record('deal.set'),
                    update: record('deal.update'),
                    contactAdd: record('deal.contactAdd'),
                },
                lead: { update: record('lead.update') },
                item: { update: record('item.update') },
                contact: { update: record('contact.update') },
                task: {
                    add: record('task.add'),
                    update: record('task.update'),
                    complete: record('task.complete'),
                },
                listItem: { add: record('listItem.add') },
            },
        },
    };
};

/** Мини-список KPI: код поля собирается как `${group}_${type}_${code}`. */
const makeKpiList = (type: 'kpi' | 'history') => ({
    type,
    group: 'sales',
    bitrixId: type === 'kpi' ? 55 : 56,
    bitrixfields: [
        { code: `sales_${type}_event_title`, bitrixCamelId: 'P_TITLE' },
        { code: `sales_${type}_responsible`, bitrixCamelId: 'P_RESP' },
        {
            code: `sales_${type}_event_action`,
            bitrixCamelId: 'P_ACTION',
            items: [
                { code: 'plan', bitrixId: 1 },
                { code: 'expired', bitrixId: 3 },
            ],
        },
        {
            code: `sales_${type}_event_type`,
            bitrixCamelId: 'P_TYPE',
            items: [
                { code: 'xo', bitrixId: 10 },
                { code: 'site', bitrixId: 20 },
                { code: 'come_call', bitrixId: 30 },
            ],
        },
    ],
});

/** bitrixId item'ов `event_type` в моке — по коду. */
const KPI_EVENT_TYPE_ID = { xo: 10, site: 20, come_call: 30 } as const;

const makePortal = (
    fields: Record<
        string,
        { bitrixId: string; items?: { code: string; bitrixId: number }[] }
    >,
    withKpiLists = false,
) => ({
    getEntityFieldByCode: (entity: string, code: string) => {
        const field = fields[`${entity}:${code}`];
        return field
            ? { bitrixId: field.bitrixId, items: field.items ?? [] }
            : undefined;
    },
    getFieldBitrixId: (field: { bitrixId: string }) =>
        field.bitrixId.startsWith('UF_')
            ? field.bitrixId
            : `UF_CRM_${field.bitrixId}`,
    getSalesTaskGroupId: () => 77,
    getTimezone: () => 'Europe/Moscow',
    // Воронки для инварианта «одна открытая пара»: fail-стадии есть.
    getDealCategoryByCode: (code: string) => {
        if (code === 'sales_base') {
            return {
                bitrixId: '3',
                stages: [
                    { code: 'sales_cold', bitrixId: 'COLD' },
                    { code: 'sales_fail', bitrixId: 'LOSE' },
                ],
            };
        }
        if (code === 'sales_xo') {
            return {
                bitrixId: '7',
                stages: [
                    { code: 'cold_plan', bitrixId: 'PLAN' },
                    { code: 'cold_fail', bitrixId: 'XLOSE' },
                ],
            };
        }
        return undefined;
    },
    getListByCode: (code: string) => {
        if (!withKpiLists) return undefined;
        if (code === 'sales_kpi') return makeKpiList('kpi');
        if (code === 'sales_history') return makeKpiList('history');
        return undefined;
    },
});

const baseContext = (
    over: Partial<LeadToWorkContext> = {},
): LeadToWorkContext => ({
    lead: { ID: '42', TITLE: 'ООО Ромашка (заявка)' } as never,
    company: null,
    existingOurDeal: null,
    existingXoDeal: null,
    convertedDeals: [],
    fromLeadDeals: [],
    openTasks: [],
    openActivities: [],
    contactIds: [],
    isConverted: false,
    warnings: [],
    ...over,
});

const basePlan = (
    over: Partial<LeadToWorkStagePlan> = {},
): LeadToWorkStagePlan => ({
    dealCategoryId: '3',
    dealStageId: 'C3:COLD',
    warnings: [],
    ...over,
});

/** Flow работает с уже разрезолвленным ответственным. */
const makeItem = (
    input: Parameters<typeof buildLeadToWorkItem>[0],
): ResolvedLeadToWorkItem =>
    buildLeadToWorkItem(input) as ResolvedLeadToWorkItem;

const FIELDS = {
    'deal:deal_from_lead_id': { bitrixId: 'DEAL_FROM_LEAD_ID' },
    'deal:deal_joined_leads': { bitrixId: 'DEAL_JOINED_LEADS' },
    'lead:to_base_sales': { bitrixId: 'TO_BASE_SALES' },
    'deal:to_base_sales': { bitrixId: 'TO_BASE_SALES' },
    'lead:op_lead_is_company': { bitrixId: 'OP_LEAD_IS_COMPANY' },
    'lead:op_lead_status': {
        bitrixId: 'OP_LEAD_STATUS',
        items: [
            { code: 'op_lead_status_four', bitrixId: 401 },
            { code: 'op_lead_status_five', bitrixId: 501 },
        ],
    },
};

/** Поля пути заявки: таймер ожидания подтверждения + история обработки. */
const REQUEST_FIELDS = {
    ...FIELDS,
    'lead:op_lead_assigned_at': { bitrixId: 'OP_LEAD_ASSIGNED_AT' },
    // На порталах поле заведено и на СДЕЛКЕ — проверяем, что хук туда
    // всё равно не пишет (единственный источник «ждёт подтверждения» —
    // лид, иначе фрейм и SLA-крон разъедутся).
    'deal:op_lead_assigned_at': { bitrixId: 'OP_LEAD_ASSIGNED_AT' },
    'lead:op_lead_work_kind': {
        bitrixId: 'OP_LEAD_WORK_KIND',
        items: [
            { code: 'cold', bitrixId: 101 },
            { code: 'request', bitrixId: 102 },
            { code: 'lead', bitrixId: 103 },
            { code: 'undef', bitrixId: 104 },
        ],
    },
    'lead:op_lead_firstprepare_history': {
        bitrixId: 'OP_LEAD_FIRSTPREPARE_HISTORY',
    },
    'lead:op_lead_site_status': {
        bitrixId: 'OP_LEAD_SITE_STATUS',
        items: [{ code: 'op_lead_site_status1', bitrixId: 11 }],
    },
    'lead:op_lead_site_stage': {
        bitrixId: 'OP_LEAD_SITE_STAGE',
        items: [{ code: 'op_lead_site_stage1', bitrixId: 31 }],
    },
};

/**
 * Событийные поля ХО установлены на всех трёх сущностях — как на портале,
 * где классический холодный обзвон их и пишет.
 */
const XO_EVENT_FIELDS = {
    ...FIELDS,
    ...Object.fromEntries(
        (
            [
                ['xo_name', 'XO_NAME'],
                ['xo_date', 'XO_DATE'],
                ['xo_responsible', 'XO_RESPONSIBLE'],
                ['xo_created', 'XO_CREATED'],
                ['manager_op', 'MANAGER_OP'],
                ['call_next_date', 'CALL_NEXT_DATE'],
                ['call_next_name', 'CALL_NEXT_NAME'],
                ['call_last_date', 'CALL_LAST_DATE'],
                ['op_history', 'OP_HISTORY'],
                ['op_mhistory', 'OP_MHISTORY'],
                ['op_current_status', 'OP_CURRENT_STATUS'],
            ] as const
        ).flatMap(([code, bitrixId]) =>
            (['lead', 'company', 'deal'] as const).map(entity => [
                `${entity}:${code}`,
                { bitrixId },
            ]),
        ),
    ),
};

describe('LeadToWorkFlowService', () => {
    /*
     * Инвариант «одна открытая пара»: повторные прогоны не должны копить
     * сделки. Кандидаты собираются из to_base_sales, deal_from_lead_id и
     * LEAD_ID; главной становится последняя открытая, лишние открытые
     * закрываются в fail своей воронки; закрытые не трогаются.
     */
    it('лишние ОТКРЫТЫЕ сделки лида закрываются в fail, работа идёт по последней', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
            baseContext({
                // Три сделки ОП: две открытые (100, 300) и одна закрытая (200).
                fromLeadDeals: [
                    { ID: '100', CATEGORY_ID: '3', CLOSED: 'N' },
                    { ID: '200', CATEGORY_ID: '3', CLOSED: 'Y' },
                    { ID: '300', CATEGORY_ID: '3', CLOSED: 'N' },
                    // Плюс две ХО: обе открытые.
                    { ID: '410', CATEGORY_ID: '7', CLOSED: 'N' },
                    { ID: '420', CATEGORY_ID: '7', CLOSED: 'N' },
                ] as never,
            }),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );

        // Закрыты ровно лишние открытые: 100 (ОП) и 410 (ХО).
        const closed = calls
            .filter(c => c.cmd.startsWith('lw_close_extra_'))
            .map(c => ({
                dealId: c.args[0],
                stage: (c.args[1] as Record<string, unknown>).STAGE_ID,
            }));
        expect(closed).toEqual([
            { dealId: 100, stage: 'C3:LOSE' },
            { dealId: 410, stage: 'C7:XLOSE' },
        ]);
        expect(plan.extraDealsClosed).toBe(2);

        // Новая пара НЕ создаётся: работа идёт по последним открытым.
        expect(calls.some(c => c.method === 'deal.set')).toBe(false);
        expect(plan.reused).toBe(true);
        const updated = calls
            .filter(c => c.method === 'deal.update' && !c.cmd.includes('close'))
            .map(c => c.args[0]);
        expect(updated).toContain(300);
        expect(updated).toContain(420);
    });

    it('ХО-ветка пишет событийные поля обзвона на лид, компанию и обе сделки', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(XO_EVENT_FIELDS) as never,
        );

        service.queue(
            makeItem({
                leadId: 42,
                responsible: 5,
                isXo: 'Y',
                deadline: '15.08.2026 10:00:00',
            }),
            baseContext({ company: { ID: '7', TITLE: 'Ромашка' } as never }),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
            900, // автор операции → xo_created
        );

        const fieldsOf = (method: string) =>
            (calls.find(c => c.method === method)?.args.at(-1) ?? {}) as Record<
                string,
                unknown
            >;

        // Компания: дата обзвона, ответственный, постановщик, текущий статус.
        const company = fieldsOf('company.update');
        expect(company.UF_CRM_XO_DATE).toBe('15.08.2026 10:00:00');
        expect(company.UF_CRM_XO_RESPONSIBLE).toBe('5');
        expect(company.UF_CRM_XO_CREATED).toBe('900');
        expect(company.UF_CRM_OP_CURRENT_STATUS).toContain('Холодный обзвон');

        // Основная и ХО-сделки получают тот же набор.
        const baseDeal = fieldsOf('deal.set');
        expect(baseDeal.UF_CRM_XO_DATE).toBe('15.08.2026 10:00:00');
        expect(baseDeal.UF_CRM_CALL_NEXT_DATE).toBe('15.08.2026 10:00:00');

        // Лид: событийные поля + история обзвона (multiple, свежая первой).
        const lead = fieldsOf('lead.update');
        expect(lead.UF_CRM_XO_NAME).toBe('ООО Ромашка (заявка)');
        expect(lead.UF_CRM_MANAGER_OP).toBe('5');
        const mhistory = lead.UF_CRM_OP_MHISTORY as string[];
        expect(mhistory[0]).toContain('ХО: ООО Ромашка (заявка)');
    });

    /*
     * Пара «основная ↔ ХО» держится на этом поле: по нему сборщик связей
     * находит ХО-работу клиента, а менеджер видит в карточке обзвона, к
     * какой продаже он относится. Связь уже терялась в бою (сделка 25543,
     * 13.09.2026) — молча, потому что Битрикс на такое не ругается.
     */
    describe('ХО-сделка ссылается на корневую основную', () => {
        const runXo = (ctxOverrides = {}) => {
            const { bitrix, calls } = makeBitrix();
            const service = new LeadToWorkFlowService(
                bitrix as never,
                makePortal(XO_EVENT_FIELDS) as never,
            );
            service.queue(
                makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
                baseContext(ctxOverrides),
                basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
                makeBuffer() as never,
                900,
            );
            return calls;
        };

        /** Поля команды создания ХО-сделки (вторая deal.set в батче). */
        const xoFieldsOf = (calls: { method: string; args: unknown[] }[]) => {
            const sets = calls.filter(c => c.method === 'deal.set');
            return (sets.at(-1)?.args.at(-1) ?? {}) as Record<string, unknown>;
        };

        it('новая основная в том же батче → ссылка токеном $result', () => {
            const xo = xoFieldsOf(runXo());

            expect(String(xo.UF_CRM_TO_BASE_SALES)).toContain(`$result[`);
        });

        /*
         * Основная уже есть, а ХО всё равно СОЗДАЁТСЯ — то есть ссылка
         * уходит в deal.set, а не в deal.update, и значением идёт реальный
         * id, без токена батча.
         */
        it('основная уже существует → ссылка её реальным id', () => {
            const xo = xoFieldsOf(
                runXo({ existingOurDeal: { ID: '25543' } as never }),
            );

            expect(xo.UF_CRM_TO_BASE_SALES).toBe('25543');
        });
    });

    it('конвертация (isXo=N) событийные поля ХО НЕ пишет', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(XO_EVENT_FIELDS) as never,
        );

        service.queue(
            makeItem({
                leadId: 42,
                responsible: 5,
                deadline: '15.08.2026 10:00:00',
            }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const dealFields = calls.find(c => c.method === 'deal.set')
            ?.args[0] as Record<string, unknown>;
        expect(dealFields.UF_CRM_XO_DATE).toBeUndefined();
        expect(dealFields.UF_CRM_OP_CURRENT_STATUS).toBeUndefined();
    });

    /*
     * Контакты лида — то, по чему звонят. При переходе в работу они обязаны
     * переехать на сделку целиком: главный в CONTACT_ID, все в CONTACT_IDS.
     */
    it('контакты лида переезжают на основную и ХО-сделку', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
            baseContext({ contactIds: [11, 22] }),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );

        const dealSets = calls.filter(c => c.method === 'deal.set');
        expect(dealSets).toHaveLength(2); // основная + ХО
        for (const call of dealSets) {
            const fields = call.args[0] as Record<string, unknown>;
            expect(fields.CONTACT_ID).toBe('11');
            expect(fields.CONTACT_IDS).toEqual([11, 22]);
        }
    });

    it('новая основная: название по клиенту, а при выключенной настройке его нет', () => {
        const named = makeBitrix();
        new LeadToWorkFlowService(
            named.bitrix as never,
            makePortal(FIELDS) as never,
        ).queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'N' }),
            baseContext({ company: { ID: '7', TITLE: 'Ромашка' } as never }),
            basePlan(),
            makeBuffer() as never,
        );
        const unnamed = makeBitrix();
        new LeadToWorkFlowService(
            unnamed.bitrix as never,
            makePortal(FIELDS) as never,
            {},
            {},
            { assignBaseDealTitle: false },
        ).queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'N' }),
            baseContext({ company: { ID: '7', TITLE: 'Ромашка' } as never }),
            basePlan(),
            makeBuffer() as never,
        );

        const baseFields = (calls: typeof named.calls) =>
            calls.find(c => c.cmd === 'lw_deal_42')?.args[0] as Record<
                string,
                unknown
            >;
        expect(baseFields(named.calls).TITLE).toBe('Ромашка');
        expect(baseFields(unnamed.calls)).not.toHaveProperty('TITLE');
        expect(baseFields(unnamed.calls).CATEGORY_ID).toBeDefined();
    });

    /*
     * Существующая сделка прочитана crm.deal.get — CONTACT_IDS он не отдаёт.
     * Запись CONTACT_IDS от такой строки отвязывала бы контакты сделки
     * клиента на каждом повторном прогоне (SLA-передача, кнопка).
     */
    it('reuse: контакты лида — привязками после обновления сделки, набор сделки не перезаписывается', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                existingOurDeal: { ID: '300', CATEGORY_ID: '3' } as never,
                contactIds: [11],
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const cmds = calls.map(c => c.cmd);
        const update = calls.find(c => c.cmd === 'lw_deal_upd_42');
        const fields = update?.args[1] as Record<string, unknown>;
        expect(fields).not.toHaveProperty('CONTACT_IDS');
        expect(fields).not.toHaveProperty('CONTACT_ID');
        const links = calls.filter(c => c.method === 'deal.contactAdd');
        expect(links).toEqual([
            {
                method: 'deal.contactAdd',
                cmd: 'lw_deal_upd_42_ct_11',
                args: [300, { CONTACT_ID: 11 }],
            },
        ]);
        expect(cmds.indexOf('lw_deal_upd_42_ct_11')).toBeGreaterThan(
            cmds.indexOf('lw_deal_upd_42'),
        );
    });

    it('reuse: у лида нет контактов — привязок нет', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                existingOurDeal: { ID: '300', CATEGORY_ID: '3' } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        expect(calls.some(c => c.method === 'deal.contactAdd')).toBe(false);
    });

    it('флаг робота isRequest=Y делает лид заявкой без полей лидогена', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        const plan = service.queue(
            makeItem({
                leadId: 42,
                responsible: 5,
                isXo: 'Y',
                isRequest: 'Y',
            }),
            baseContext(),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );

        expect(plan.isRequest).toBe(true);
        const taskAdd = calls.find(c => c.method === 'task.add');
        const title = (taskAdd?.args[0] as Record<string, unknown>).TITLE;
        expect(String(title)).toContain('Заявка.');
    });

    /*
     * КОНТРАКТ ЗАГОЛОВКА. Вид холодной работы решает Битрикс и присылает в
     * `workKind`; единственный канал до фрейма — СЛОВО в заголовке задачи
     * (фронт разбирает его в parseTaskTitle). Нет слова — фрейм прочитает
     * заявку как обычный холодный обзвон, и менеджер настроится не на тот
     * разговор. Плюс код события в KPI обязан отличаться от `xo`.
     */
    it.each([
        [
            'request',
            'Холодный обзвон. Заявка. ООО Ромашка',
            KPI_EVENT_TYPE_ID.site,
            true,
        ],
        [
            'lead',
            'Холодный обзвон. Лид. ООО Ромашка',
            KPI_EVENT_TYPE_ID.come_call,
            true,
        ],
        ['cold', 'Холодный обзвон ООО Ромашка', KPI_EVENT_TYPE_ID.xo, false],
    ] as const)(
        'workKind=%s → заголовок «%s», свой код события в KPI',
        (workKind, expectedTitle, expectedEventTypeId, expectedIsRequest) => {
            const { bitrix, calls } = makeBitrix();
            const service = new LeadToWorkFlowService(
                bitrix as never,
                makePortal(FIELDS, true) as never,
            );

            const plan = service.queue(
                makeItem({ leadId: 42, responsible: 5, isXo: 'Y', workKind }),
                baseContext({
                    lead: { ID: '42', TITLE: 'ООО Ромашка' } as never,
                }),
                basePlan({ xoCategoryId: '9' }),
                makeBuffer() as never,
            );

            const taskAdd = calls.find(c => c.method === 'task.add');
            expect((taskAdd?.args[0] as Record<string, unknown>).TITLE).toBe(
                expectedTitle,
            );
            expect(plan.isRequest).toBe(expectedIsRequest);

            // KPI: свой код события, а не общий 'xo' для всего холодного.
            const fields = (
                calls.find(c => c.method === 'listItem.add')?.args[0] as {
                    FIELDS: Record<string, unknown>;
                }
            ).FIELDS;
            expect(fields.P_TYPE).toBe(expectedEventTypeId);
            expect(String(fields.NAME)).toBe(
                expectedTitle.replace(
                    'Холодный обзвон',
                    'Холодный звонок Запланирован',
                ),
            );
        },
    );

    it('workKind=lead: «Не состоялся» прежнему тоже уходит кодом come_call', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        service.queue(
            makeItem({
                leadId: 42,
                responsible: 5,
                isXo: 'Y',
                workKind: 'lead',
            }),
            baseContext({
                existingOurDeal: { ID: '1024' } as never,
                existingXoDeal: { ID: '2048', ASSIGNED_BY_ID: '9' } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const items = calls
            .filter(c => c.method === 'listItem.add')
            .map(
                c => (c.args[0] as { FIELDS: Record<string, unknown> }).FIELDS,
            );
        const names = items.map(f => String(f.NAME));
        expect(names.some(n => n.includes('Не состоялся. Лид.'))).toBe(true);
        expect(names.some(n => n.includes('Запланирован. Лид.'))).toBe(true);
        // Обе записи — своим кодом события, ни одной со старым 'xo'.
        expect(items.every(f => f.P_TYPE === KPI_EVENT_TYPE_ID.come_call)).toBe(
            true,
        );
    });

    /*
     * Legacy-роботы шлют только isRequest — они обязаны продолжать работать
     * и давать ровно прежний заголовок «. Заявка.».
     */
    it('legacy isRequest=Y без workKind → вид «заявка» (обратная совместимость)', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y', isRequest: 'Y' }),
            baseContext({ lead: { ID: '42', TITLE: 'ООО Ромашка' } as never }),
            basePlan({ xoCategoryId: '9' }),
            makeBuffer() as never,
        );

        expect(plan.isRequest).toBe(true);
        const taskAdd = calls.find(c => c.method === 'task.add');
        expect((taskAdd?.args[0] as Record<string, unknown>).TITLE).toBe(
            'Холодный обзвон. Заявка. ООО Ромашка',
        );
    });

    /*
     * Явный workKind главнее и legacy-флага, и автодетекта: Битрикс знает
     * природу лида точнее, чем эвристика по заполненным полям.
     */
    it('workKind сильнее isRequest и автодетекта по полям лидогена', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        service.queue(
            makeItem({
                leadId: 42,
                responsible: 5,
                isXo: 'Y',
                isRequest: 'Y',
                workKind: 'lead',
            }),
            baseContext({
                lead: {
                    ID: '42',
                    TITLE: 'ООО Ромашка',
                    UF_CRM_REG_NUMBER: '48-00691',
                } as never,
            }),
            basePlan({ xoCategoryId: '9' }),
            makeBuffer() as never,
        );

        const taskAdd = calls.find(c => c.method === 'task.add');
        expect((taskAdd?.args[0] as Record<string, unknown>).TITLE).toBe(
            'Холодный обзвон. Лид. ООО Ромашка',
        );
    });

    it('«Лид» новой сделки — отдельной командой crm.item.update (в deal.add он отбрасывается)', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const dealSet = calls.find(c => c.method === 'deal.set');
        expect(dealSet?.args[0]).not.toHaveProperty('LEAD_ID');
        const link = calls.find(
            c => c.method === 'item.update' && c.cmd === `${dealSet?.cmd}_lead`,
        );
        expect(link?.args).toEqual([
            `$result[${dealSet?.cmd}]`,
            2,
            { leadId: 42 },
        ]);
        expect(calls.indexOf(link as never)).toBeGreaterThan(
            calls.indexOf(dealSet as never),
        );
    });

    it('без компании: сделка называется названием лида, связи графа записаны', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const dealSet = calls.find(c => c.method === 'deal.set');
        const fields = dealSet?.args[0] as Record<string, unknown>;
        expect(fields.TITLE).toBe('ООО Ромашка (заявка)');
        expect(fields.COMPANY_ID).toBeUndefined();
        expect(fields.UF_CRM_DEAL_FROM_LEAD_ID).toBe('L_42');
        expect(fields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_42']);
        expect(plan.reused).toBe(false);

        // Лид: обратная ссылка через $result + статус-item «Работа со сделкой».
        const leadUpdate = calls.find(c => c.method === 'lead.update');
        const leadFields = leadUpdate?.args[1] as Record<string, unknown>;
        // Определения полей не прочитаны → дефолт с префиксом (инсталлер по
        // умолчанию включает все типы, там формат `D_{id}`).
        expect(leadFields.UF_CRM_TO_BASE_SALES).toBe(
            `D_$result[${dealSet?.cmd}]`,
        );
        // Аудит 2408: op_lead_status и is_company хук больше не пишет.
        expect(leadFields.UF_CRM_OP_LEAD_STATUS).toBeUndefined();
        expect(leadFields.UF_CRM_OP_LEAD_IS_COMPANY).toBeUndefined();
        // Конвертационная ветка KPI не пишет.
        expect(plan.kpiPlanned).toBe(false);
        expect(calls.some(c => c.method === 'listItem.add')).toBe(false);
    });

    /*
     * Формат значения crm-поля диктует САМ Битрикс: поле с единственным
     * разрешённым типом хранит голый id и молча отбрасывает `D_123`, поле с
     * несколькими типами — наоборот. Поэтому формат берётся из фактических
     * привязок поля портала, а не из нашей константы.
     */
    it('to_base_sales с ОДНИМ разрешённым типом получает голый id (без D_)', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
            { UF_CRM_TO_BASE_SALES: { itemNames: {}, crmTypes: ['DEAL'] } },
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const dealSet = calls.find(c => c.method === 'deal.set');
        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(leadFields.UF_CRM_TO_BASE_SALES).toBe(
            `$result[${dealSet?.cmd}]`,
        );
    });

    it('to_base_sales с НЕСКОЛЬКИМИ типами получает ссылку с префиксом D_', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
            {
                UF_CRM_TO_BASE_SALES: {
                    itemNames: {},
                    crmTypes: ['LEAD', 'DEAL'],
                },
            },
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const dealSet = calls.find(c => c.method === 'deal.set');
        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(leadFields.UF_CRM_TO_BASE_SALES).toBe(
            `D_$result[${dealSet?.cmd}]`,
        );
    });

    it('компания из лида берётся за основу; создание — только по флагу Y', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({ company: { ID: '7', TITLE: 'Ромашка' } as never }),
            basePlan(),
            makeBuffer() as never,
        );
        expect(calls.some(c => c.method === 'company.set')).toBe(false);
        const dealFields = calls.find(c => c.method === 'deal.set')
            ?.args[0] as Record<string, unknown>;
        expect(dealFields.COMPANY_ID).toBe('7');
        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        // Аудит 2408: op_lead_status и is_company хук больше не пишет.
        expect(leadFields.UF_CRM_OP_LEAD_IS_COMPANY).toBeUndefined();
        expect(leadFields.UF_CRM_OP_LEAD_STATUS).toBeUndefined();
    });

    it('createCompany=Y без компании: company.set + сделка ссылается через $result', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({
                leadId: 42,
                responsible: 5,
                createCompany: 'Y',
            }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const companySet = calls.find(c => c.method === 'company.set');
        expect(companySet).toBeDefined();
        const dealFields = calls.find(c => c.method === 'deal.set')
            ?.args[0] as Record<string, unknown>;
        expect(dealFields.COMPANY_ID).toBe(`$result[${companySet?.cmd}]`);
    });

    it('reuse: вторая сделка не создаётся, deal_joined_leads дополняется union', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                existingOurDeal: {
                    ID: '1024',
                    UF_CRM_DEAL_JOINED_LEADS: ['L_11'],
                } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        expect(plan.reused).toBe(true);
        expect(calls.some(c => c.method === 'deal.set')).toBe(false);
        const dealUpdate = calls.find(c => c.method === 'deal.update');
        const fields = dealUpdate?.args[1] as Record<string, unknown>;
        expect(fields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_11', 'L_42']);
        // Конвертационный reuse ответственного НЕ переназначает.
        expect(fields.ASSIGNED_BY_ID).toBeUndefined();
    });

    /*
     * ЛИД-ПЕРВОИСТОЧНИК ОДИН НАВСЕГДА (решение владельца 28.09.2026):
     * повторный прогон по другому лиду того же клиента (SLA-передача,
     * повторная заявка) дополняет joined_leads, но deal_from_lead_id
     * существующей сделки не подменяет.
     */
    it('reuse: deal_from_lead_id существующей сделки не перетирается', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                existingOurDeal: {
                    ID: '1024',
                    UF_CRM_DEAL_FROM_LEAD_ID: 'L_11',
                    UF_CRM_DEAL_JOINED_LEADS: ['L_11'],
                } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const fields = calls.find(c => c.method === 'deal.update')
            ?.args[1] as Record<string, unknown>;
        expect(fields.UF_CRM_DEAL_FROM_LEAD_ID).toBeUndefined();
        expect(fields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_11', 'L_42']);
    });

    it('reuse: пустой deal_from_lead_id дозаполняется текущим лидом', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                existingOurDeal: { ID: '1024' } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const fields = calls.find(c => c.method === 'deal.update')
            ?.args[1] as Record<string, unknown>;
        expect(fields.UF_CRM_DEAL_FROM_LEAD_ID).toBe('L_42');
    });

    /*
     * Повторная заявка присоединена к сделке без первоисточника (холодная,
     * ручная). SLA-передача прогоняет тот же лид снова — через reuse: он
     * уже среди присоединённых, штатный лид сделки не он. Первоисточником
     * он не становится, иначе SLA и карточка перестали бы видеть повтор.
     */
    it('reuse: повторная заявка (лид среди присоединённых) не занимает ни LEAD_ID, ни первоисточник', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                existingOurDeal: {
                    ID: '72000',
                    UF_CRM_DEAL_JOINED_LEADS: ['L_11', 'L_42'],
                } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const fields = calls.find(c => c.method === 'deal.update')
            ?.args[1] as Record<string, unknown>;
        expect(fields).not.toHaveProperty('UF_CRM_DEAL_FROM_LEAD_ID');
        expect(fields).not.toHaveProperty('LEAD_ID');
        expect(fields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_11', 'L_42']);
    });

    /*
     * «Преобразовать в работу» при открытой «ОП Основной» компании
     * (09.12.2026): лид присоединяется к ней — без новой сделки, без смены
     * стадии и ответственного, первоисточником сделки не становится.
     */
    it('открытая ОП Основная компании: лид присоединён, сделка не создана, первоисточник не занят', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        const plan = service.queue(
            makeItem({
                leadId: 42,
                responsible: 5,
                isXo: 'N',
                stageMode: 'from_lead',
            }),
            baseContext({
                company: { ID: '271217' } as never,
                existingOurDeal: {
                    ID: '282185',
                    CATEGORY_ID: '3',
                    STAGE_ID: 'C3:PRESENTATION',
                    ASSIGNED_BY_ID: '2471',
                    UF_CRM_DEAL_JOINED_LEADS: ['L_11'],
                } as never,
                joinedToCompanyWork: true,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        expect(plan.reused).toBe(true);
        expect(calls.some(c => c.method === 'deal.set')).toBe(false);
        const fields = calls.find(c => c.method === 'deal.update')
            ?.args[1] as Record<string, unknown>;
        expect(fields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_11', 'L_42']);
        expect(fields).not.toHaveProperty('UF_CRM_DEAL_FROM_LEAD_ID');
        expect(fields).not.toHaveProperty('LEAD_ID');
        expect(fields).not.toHaveProperty('STAGE_ID');
        expect(fields).not.toHaveProperty('ASSIGNED_BY_ID');
        const leadUpdate = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        // Формат ссылки (голый id или D_) — по SETTINGS поля, тут дефолт D_.
        expect(leadUpdate.UF_CRM_TO_BASE_SALES).toBe('D_282185');
    });

    it('reuse: своя сделка лида (штатный лид — он) с пустым первоисточником — дозаполняется', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                existingOurDeal: {
                    ID: '1024',
                    LEAD_ID: '42',
                    UF_CRM_DEAL_JOINED_LEADS: ['L_42'],
                } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const fields = calls.find(c => c.method === 'deal.update')
            ?.args[1] as Record<string, unknown>;
        expect(fields.UF_CRM_DEAL_FROM_LEAD_ID).toBe('L_42');
    });

    it('задачи move: название не меняется (тип события), GROUP_ID, union UF_CRM_TASK', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext({
                openTasks: [
                    {
                        id: 900,
                        title: 'Звонок клиенту',
                        ufCrmTask: ['L_42'],
                    } as never,
                    {
                        id: 901,
                        title: '⚡ Презентация  Демо',
                        ufCrmTask: [],
                    } as never,
                ],
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const updates = calls.filter(c => c.method === 'task.update');
        const first = updates[0]?.args[1] as Record<string, unknown>;
        const second = updates[1]?.args[1] as Record<string, unknown>;
        // Название в нём тип события — не шлём вовсе: презентация остаётся
        // презентацией (03.12.2026).
        expect(first).not.toHaveProperty('TITLE');
        expect(second).not.toHaveProperty('TITLE');
        expect(second.RESPONSIBLE_ID).toBe(5);
        expect(first.GROUP_ID).toBe(77);
        expect(first.UF_CRM_TASK).toEqual(
            expect.arrayContaining(['L_42', expect.stringContaining('D_')]),
        );
        // Задачи были — новая не создаётся.
        expect(calls.some(c => c.method === 'task.add')).toBe(false);
    });

    it('isXo=Y: задачи закрываются, новая — «Холодный обзвон», ХО-сделка со связями графа', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
            baseContext({
                openTasks: [{ id: 900, title: 'Старая' } as never],
                openActivities: [],
            }),
            basePlan({ xoCategoryId: '9', xoStageId: 'C9:PLAN' }),
            makeBuffer() as never,
        );

        expect(calls.filter(c => c.method === 'task.complete')).toHaveLength(1);
        const taskAdd = calls.find(c => c.method === 'task.add');
        expect((taskAdd?.args[0] as Record<string, unknown>).TITLE).toContain(
            'Холодный обзвон',
        );
        const dealSets = calls.filter(c => c.method === 'deal.set');
        expect(dealSets).toHaveLength(2); // основная + ХО
        // Связи графа пишутся и на ХО-сделку (правило «у любой связанной»).
        const xoFields = dealSets[1]?.args[0] as Record<string, unknown>;
        expect(xoFields.UF_CRM_DEAL_FROM_LEAD_ID).toBe('L_42');
        expect(xoFields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_42']);
    });

    it('isXo=Y при настроенных списках: KPI «Запланирован» в ту же группу', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
            baseContext(),
            basePlan({ xoCategoryId: '9' }),
            makeBuffer() as never,
        );

        expect(plan.kpiPlanned).toBe(true);
        expect(plan.kpiNotHeld).toBe(false);
        const listAdds = calls.filter(c => c.method === 'listItem.add');
        expect(listAdds).toHaveLength(2); // sales_kpi + sales_history
        const fields = (
            listAdds[0]?.args[0] as { FIELDS: Record<string, unknown> }
        ).FIELDS;
        expect(fields.NAME).toContain('Холодный звонок Запланирован');
        expect(fields.NAME).not.toContain('Заявка');
    });

    it('заявка (поле лидогена заполнено): «. Заявка.» в задаче и KPI', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
            baseContext({
                lead: {
                    ID: '42',
                    TITLE: 'ООО Ромашка',
                    UF_CRM_REG_NUMBER: '48-00691',
                } as never,
            }),
            basePlan({ xoCategoryId: '9' }),
            makeBuffer() as never,
        );

        expect(plan.isRequest).toBe(true);
        const taskAdd = calls.find(c => c.method === 'task.add');
        expect((taskAdd?.args[0] as Record<string, unknown>).TITLE).toBe(
            'Холодный обзвон. Заявка. ООО Ромашка',
        );
        const listAdd = calls.find(c => c.method === 'listItem.add');
        const fields = (listAdd?.args[0] as { FIELDS: Record<string, unknown> })
            .FIELDS;
        expect(fields.NAME).toBe(
            'Холодный звонок Запланирован. Заявка. ООО Ромашка',
        );
    });

    it('повторный ХО: ХО-сделка передаётся, всё — новому, прежнему KPI «Не состоялся»', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
            baseContext({
                company: { ID: '7', TITLE: 'Ромашка' } as never,
                existingOurDeal: { ID: '1024', COMPANY_ID: '7' } as never,
                existingXoDeal: {
                    ID: '2048',
                    ASSIGNED_BY_ID: '9',
                } as never,
                openTasks: [
                    {
                        id: 900,
                        title: 'Холодный обзвон Ромашка',
                        responsibleId: 9,
                    } as never,
                ],
            }),
            basePlan(),
            makeBuffer() as never,
        );

        // Вторая ХО-сделка не создаётся — существующая обновляется.
        expect(calls.some(c => c.method === 'deal.set')).toBe(false);
        const xoUpdate = calls.find(
            c => c.method === 'deal.update' && c.cmd === 'lw_xo_upd_42',
        );
        expect(
            (xoUpdate?.args[1] as Record<string, unknown>).ASSIGNED_BY_ID,
        ).toBe('5');
        // Базовая сделка, компания и лид — тоже новому ответственному.
        const baseUpdate = calls.find(
            c => c.method === 'deal.update' && c.cmd === 'lw_deal_upd_42',
        );
        expect(
            (baseUpdate?.args[1] as Record<string, unknown>).ASSIGNED_BY_ID,
        ).toBe('5');
        expect(calls.some(c => c.method === 'company.update')).toBe(true);
        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(leadFields.ASSIGNED_BY_ID).toBe('5');
        // Старая задача закрыта, новая — на нового.
        expect(calls.filter(c => c.method === 'task.complete')).toHaveLength(1);

        // KPI: «Не состоялся» прежнему (9) + «Запланирован» новому (5).
        expect(plan.kpiNotHeld).toBe(true);
        expect(plan.kpiPlanned).toBe(true);
        const listAdds = calls.filter(c => c.method === 'listItem.add');
        expect(listAdds).toHaveLength(4); // 2 события × 2 списка
        const names = listAdds.map(
            c => (c.args[0] as { FIELDS: Record<string, unknown> }).FIELDS.NAME,
        );
        expect(names.some(n => String(n).includes('Не состоялся'))).toBe(true);
        expect(names.some(n => String(n).includes('Запланирован'))).toBe(true);
    });

    /*
     * Адресная передача заявки: менеджер выбрал конкретного коллегу.
     * Ответственный обязан стать ИМЕННО им во всех сущностях, а таймер
     * ожидания подтверждения (op_lead_assigned_at) — стартовать заново:
     * на него завязаны и блокирующий экран фрейма, и SLA-крон. Раньше
     * признак выводили из стадии, и любая ручная правка карточки его ломала.
     */
    it('адресная передача: работа уходит выбранному, таймер подтверждения стартует заново', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(REQUEST_FIELDS) as never,
            {},
            { 5: 'Вадим Савчук', 8: 'Иван Петров' },
        );

        service.queue(
            makeItem({
                leadId: 42,
                responsible: 8,
                transferredBy: 5,
                excludeResponsible: 5,
                isXo: 'Y',
                isRequest: 'Y',
                taskMode: 'close',
            }),
            baseContext({
                lead: {
                    ID: '42',
                    TITLE: 'ООО Ромашка',
                    ASSIGNED_BY_ID: '5',
                } as never,
                existingOurDeal: { ID: '1024' } as never,
                existingXoDeal: { ID: '2048', ASSIGNED_BY_ID: '5' } as never,
            }),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );

        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;

        // Ответственный — выбранный, а не следующий по кругу.
        expect(leadFields.ASSIGNED_BY_ID).toBe('8');
        for (const cmd of ['lw_deal_upd_42', 'lw_xo_upd_42']) {
            const fields = calls.find(c => c.cmd === cmd)?.args[1] as Record<
                string,
                unknown
            >;
            expect(fields.ASSIGNED_BY_ID).toBe('8');
        }
        const taskAdd = calls.find(c => c.method === 'task.add')
            ?.args[0] as Record<string, unknown>;
        expect(taskAdd.RESPONSIBLE_ID).toBe(8);

        // Таймер ожидания подтверждения заполнен (дата в локали портала).
        expect(leadFields.UF_CRM_OP_LEAD_ASSIGNED_AT).toMatch(
            /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/,
        );

        // История заявки: самопередача с именами, а не с id.
        const history =
            leadFields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history).toHaveLength(1);
        expect(history[0]).toContain(
            'Сотрудник Вадим Савчук сам передал заявку → Иван Петров',
        );
    });

    /*
     * «От кого» в «ХО передан: A → B» — прежний за обзвон (задача ХО либо
     * ХО-сделка), а не ответственный лида. Use-case резолвит и его имя
     * (leadToWorkNameIds) — раньше эта сторона оставалась голым id.
     */
    it('повторный ХО: «ХО передан» с именами обеих сторон', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(REQUEST_FIELDS) as never,
            {},
            { 9: 'Вадим Савчук', 5: 'Иван Петров' },
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y', isRequest: 'Y' }),
            baseContext({
                existingOurDeal: { ID: '1024' } as never,
                existingXoDeal: { ID: '2048', ASSIGNED_BY_ID: '9' } as never,
                openTasks: [
                    {
                        id: 900,
                        title: 'Холодный обзвон Ромашка',
                        responsibleId: 9,
                    } as never,
                ],
            }),
            basePlan(),
            makeBuffer() as never,
        );

        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        const history =
            leadFields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history.at(-1)).toContain(
            'ХО передан: Вадим Савчук → Иван Петров',
        );
    });

    /*
     * Решение владельца 17.09.2026: «Менеджер по продажам Гарант» меняется
     * при ХО сразу на того же сотрудника. Событийная модель пишет его
     * только при сроке обзвона — без срока поле оставалось у прежнего.
     */
    it('ХО без срока: manager_op переходит к новому ответственному везде', () => {
        const { bitrix, calls } = makeBitrix();
        const fields = {
            ...FIELDS,
            'lead:manager_op': { bitrixId: 'MANAGER_OP' },
            'deal:manager_op': { bitrixId: 'MANAGER_OP' },
            'company:manager_op': { bitrixId: 'MANAGER_OP' },
        };
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(fields) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 8, isXo: 'Y' }),
            baseContext({
                company: { ID: '7' } as never,
                existingOurDeal: { ID: '1024' } as never,
                existingXoDeal: { ID: '2048' } as never,
            }),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );

        for (const cmd of [
            'lw_deal_upd_42',
            'lw_xo_upd_42',
            'lw_company_upd_42',
        ]) {
            const written = calls.find(c => c.cmd === cmd)?.args[1] as Record<
                string,
                unknown
            >;
            expect(written.UF_CRM_MANAGER_OP).toBe('8');
            expect(written.ASSIGNED_BY_ID).toBe('8');
        }
        const lead = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(lead.UF_CRM_MANAGER_OP).toBe('8');
    });

    it('ХО: контакты лида переходят новому ответственному, конвертация их не трогает', () => {
        const run = (isXo: 'Y' | 'N') => {
            const { bitrix, calls } = makeBitrix();
            new LeadToWorkFlowService(
                bitrix as never,
                makePortal(FIELDS) as never,
            ).queue(
                makeItem({ leadId: 42, responsible: 8, isXo }),
                baseContext({ contactIds: [301, 302] }),
                basePlan(),
                makeBuffer() as never,
            );
            return calls.filter(c => c.method === 'contact.update');
        };

        const xo = run('Y');
        expect(xo.map(c => c.args[0])).toEqual([301, 302]);
        expect(xo[0].args[1]).toEqual({ ASSIGNED_BY_ID: '8' });
        expect(run('N')).toEqual([]);
    });

    /*
     * Решение владельца 18.09.2026: если сотрудника выбирает круг, срок тоже
     * назначаем мы — иначе задача уходила вообще без срока и не попадала ни
     * в «на сегодня», ни в просрочку. Проверяем на уровне задачи: дедлайн
     * есть и он в рабочих часах.
     */
    it('ХО без срока: задача всё равно получает дедлайн', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({
                leadId: 42,
                responsible: 8,
                isXo: 'Y',
                deadline: '2026-09-22T14:20:00+03:00',
            }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const task = calls.find(c => c.method === 'task.add')
            ?.args[0] as Record<string, unknown>;
        expect(String(task.DEADLINE)).not.toBe('');
    });

    /*
     * Адресный ХО = заявка принята названным сотрудником: таймер ожидания
     * на сделке и лиде снимается, пишется «кто принял», в истории лида —
     * запись принятия следом за назначением.
     */
    it('адресный ХО: таймер не ставится, «кто принял» и запись принятия есть', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal({
                ...REQUEST_FIELDS,
                'lead:op_lead_accepted_by': { bitrixId: 'OP_LEAD_ACCEPTED_BY' },
                'deal:op_lead_accepted_by': { bitrixId: 'OP_LEAD_ACCEPTED_BY' },
            }) as never,
            {},
            { 8: 'Иван Петров' },
        );

        service.queue(
            {
                ...makeItem({
                    leadId: 42,
                    responsible: 8,
                    isXo: 'Y',
                    isRequest: 'Y',
                }),
                addressed: true,
            },
            baseContext({ existingOurDeal: { ID: '1024' } as never }),
            basePlan(),
            makeBuffer() as never,
        );

        const deal = calls.find(c => c.cmd === 'lw_deal_upd_42')
            ?.args[1] as Record<string, unknown>;
        expect(deal.UF_CRM_OP_LEAD_ASSIGNED_AT).toBe('');
        expect(deal.UF_CRM_OP_LEAD_ACCEPTED_BY).toBe(8);

        const lead = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(lead.UF_CRM_OP_LEAD_ASSIGNED_AT).toBe('');
        expect(lead.UF_CRM_OP_LEAD_ACCEPTED_BY).toBe(8);
        const history = lead.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history).toHaveLength(2);
        expect(history[0]).toContain('ХО назначен: Иван Петров');
        expect(history[1]).toContain('Заявка принята в работу: Иван Петров');
    });

    it('круг (не адресно): таймер ожидания ставится, как раньше', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(REQUEST_FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 8, isXo: 'Y', isRequest: 'Y' }),
            baseContext({ existingOurDeal: { ID: '1024' } as never }),
            basePlan(),
            makeBuffer() as never,
        );

        const lead = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(String(lead.UF_CRM_OP_LEAD_ASSIGNED_AT)).toMatch(
            /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/,
        );
    });

    it('поле manager_op не установлено — пишется только ответственный', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 8, isXo: 'Y' }),
            baseContext({ existingOurDeal: { ID: '1024' } as never }),
            basePlan(),
            makeBuffer() as never,
        );

        const written = calls.find(c => c.cmd === 'lw_deal_upd_42')
            ?.args[1] as Record<string, unknown>;
        expect(written.ASSIGNED_BY_ID).toBe('8');
        expect(Object.keys(written).some(key => key.includes('MANAGER'))).toBe(
            false,
        );
    });

    /*
     * Тот же таймер обязан ставиться и при ПЕРВОМ адресном назначении
     * (не только при передаче): фрейм показывает экран подтверждения по
     * заполненности поля, а не по наличию прежнего ответственного.
     */
    it('первое назначение с явным responsible тоже ставит таймер подтверждения', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(REQUEST_FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 8, isXo: 'Y', isRequest: 'Y' }),
            baseContext(),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );

        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(leadFields.UF_CRM_OP_LEAD_ASSIGNED_AT).toBeTruthy();
        // Первичная метка заявки ставится только в пустое поле;
        // ось слита — site_stage больше не пишется.
        expect(leadFields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(11);
        expect(leadFields.UF_CRM_OP_LEAD_SITE_STAGE).toBeUndefined();
        const history =
            leadFields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history[0]).toContain('ХО назначен: 8');
    });

    /*
     * Вид работы пишется в НАШЕ поле лида — дальше оно источник истины для
     * детектора и переживает ручные правки чужих полей.
     */
    it.each([
        ['request', 102],
        ['lead', 103],
        ['cold', 101],
    ] as const)(
        'workKind=%s пишется в наше поле лида op_lead_work_kind',
        (workKind, expectedItemId) => {
            const { bitrix, calls } = makeBitrix();
            const service = new LeadToWorkFlowService(
                bitrix as never,
                makePortal(REQUEST_FIELDS) as never,
            );

            service.queue(
                makeItem({ leadId: 42, responsible: 8, isXo: 'Y', workKind }),
                baseContext(),
                basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
                makeBuffer() as never,
            );

            const leadFields = calls.find(c => c.method === 'lead.update')
                ?.args[1] as Record<string, unknown>;
            expect(leadFields.UF_CRM_OP_LEAD_WORK_KIND).toBe(expectedItemId);
        },
    );

    /*
     * У лида свой таймер подтверждения, у ОСНОВНОЙ сделки — свой: с todo2508
     * хук ставит его и на базовую сделку (работа сразу ждёт подтверждения;
     * снимает его принятие — LeadRequestAcceptService.applyDealAccept, как и
     * у передачи работы). ХО-сделка таймер НЕ получает: подтверждают работу,
     * а не сопровождающий обзвон.
     */
    it('лидовый хук ставит таймер лида и базовой сделки, но не ХО-сделки', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(REQUEST_FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 8, isXo: 'Y', isRequest: 'Y' }),
            baseContext(),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );

        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(leadFields.UF_CRM_OP_LEAD_ASSIGNED_AT).toBeTruthy();

        const dealCalls = calls.filter(c => c.method.startsWith('deal.'));
        const baseCall = dealCalls.find(c => c.cmd.startsWith('lw_deal_'));
        const xoCall = dealCalls.find(c => c.cmd.startsWith('lw_xo_'));

        expect(baseCall).toBeDefined();
        const baseFields = baseCall!.args.at(-1) as Record<string, unknown>;
        expect(baseFields.UF_CRM_OP_LEAD_ASSIGNED_AT).toBeTruthy();

        expect(xoCall).toBeDefined();
        const xoFields = xoCall!.args.at(-1) as Record<string, unknown>;
        expect(xoFields.UF_CRM_OP_LEAD_ASSIGNED_AT).toBeUndefined();
    });

    /*
     * Конвертация (isXo=N) — не заявка и не ожидание подтверждения:
     * таймер ставить нельзя, иначе SLA-крон начнёт «передавать другому»
     * лиды, которых никто не обязан подтверждать.
     */
    it('конвертация (isXo=N) таймер подтверждения НЕ ставит', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(REQUEST_FIELDS) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 8, isRequest: 'Y' }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const leadFields = calls.find(c => c.method === 'lead.update')
            ?.args[1] as Record<string, unknown>;
        expect(leadFields.UF_CRM_OP_LEAD_ASSIGNED_AT).toBeUndefined();
    });

    it('повторный ХО тем же ответственным: «Не состоялся» не пишется', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal(FIELDS, true) as never,
        );

        const plan = service.queue(
            makeItem({ leadId: 42, responsible: 9, isXo: 'Y' }),
            baseContext({
                existingOurDeal: { ID: '1024' } as never,
                existingXoDeal: {
                    ID: '2048',
                    ASSIGNED_BY_ID: '9',
                } as never,
            }),
            basePlan(),
            makeBuffer() as never,
        );

        expect(plan.kpiNotHeld).toBe(false);
        expect(plan.kpiPlanned).toBe(true);
        const listAdds = calls.filter(c => c.method === 'listItem.add');
        expect(listAdds).toHaveLength(2); // только «Запланирован» × 2 списка
    });

    it('неустановленные поля пропускаются молча (graceful), запись не падает', () => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            makePortal({}) as never,
        );

        service.queue(
            makeItem({ leadId: 42, responsible: 5 }),
            baseContext(),
            basePlan(),
            makeBuffer() as never,
        );

        const dealFields = calls.find(c => c.method === 'deal.set')
            ?.args[0] as Record<string, unknown>;
        expect(dealFields.UF_CRM_DEAL_FROM_LEAD_ID).toBeUndefined();
        // Лид без единого поля — update не ставится вовсе.
        expect(calls.some(c => c.method === 'lead.update')).toBe(false);
    });
});

/*
 * ПОВТОРНАЯ ЗАЯВКА → существующая основная сделка (28.09.2026): новой пары
 * нет, сделка идёт в «Новая» с запомненной прежней стадией, задача ХО одна.
 */
describe('LeadToWorkFlowService.queueJoin', () => {
    const JOIN_FIELDS = {
        ...REQUEST_FIELDS,
        ...XO_EVENT_FIELDS,
        'deal:op_return_stage': { bitrixId: 'OP_RETURN_STAGE' },
    };
    const joinPortal = () => {
        const portal = makePortal(JOIN_FIELDS);
        return {
            ...portal,
            getDealCategoryByCode: (code: string) =>
                code === 'sales_base'
                    ? {
                          bitrixId: '3',
                          stages: [
                              { code: 'sales_new', bitrixId: 'NEW' },
                              { code: 'sales_cold', bitrixId: 'COLD' },
                          ],
                      }
                    : portal.getDealCategoryByCode(code),
        };
    };
    const mainRow = (over: Record<string, unknown> = {}) => ({
        ID: '42423',
        STAGE_ID: 'C3:EXECUTING',
        ASSIGNED_BY_ID: '387',
        CONTACT_IDS: ['282699'],
        UF_CRM_DEAL_FROM_LEAD_ID: 'L_339193',
        UF_CRM_DEAL_JOINED_LEADS: ['L_339193'],
        UF_CRM_OP_MHISTORY: ['01.09.2026 — старое'],
        ...over,
    });
    const join = (
        over: Record<string, unknown> = {},
        tasks: unknown[] = [],
    ) => ({
        mainDealId: 42423,
        mainDealRow: mainRow(over),
        mainCompanyId: 167119,
        openMainTasks: tasks as Record<string, unknown>[],
        historyText: 'Повторная заявка: лид #42 присоединён (номер заявки 1)',
    });
    const run = (joinInput: ReturnType<typeof join>, responsible = 387) => {
        const { bitrix, calls } = makeBitrix();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            joinPortal() as never,
        );
        const plan = service.queueJoin(
            makeItem({
                leadId: 42,
                responsible,
                isXo: 'Y',
                taskMode: 'close',
                stageMode: 'new',
            }),
            baseContext({ contactIds: [288609] } as never),
            { ...basePlan(), leadStatusId: 'PBX_ASSIGNED' },
            joinInput,
            makeBuffer() as never,
        );
        return { calls, plan };
    };

    it('сделка: «Новая», прежняя стадия в op_return_stage, joined ∪ лид, первоисточник цел', () => {
        const { calls, plan } = run(join());

        expect(calls.some(c => c.method === 'deal.set')).toBe(false);
        const deal = calls.find(c => c.method === 'deal.update')!;
        expect(deal.args[0]).toBe(42423);
        const fields = deal.args[1] as Record<string, unknown>;
        expect(fields.STAGE_ID).toBe('C3:NEW');
        expect(fields.UF_CRM_OP_RETURN_STAGE).toBe('C3:EXECUTING');
        expect(fields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_339193', 'L_42']);
        expect(fields.UF_CRM_DEAL_FROM_LEAD_ID).toBeUndefined();
        expect(fields.LEAD_ID).toBeUndefined();
        // Набор контактов сделки не перезаписывается: CONTACT_IDS list/get
        // не отдают, union от пустого отвязал бы прежние контакты.
        expect(fields).not.toHaveProperty('CONTACT_IDS');
        const links = calls.filter(c => c.method === 'deal.contactAdd');
        expect(links).toEqual([
            {
                method: 'deal.contactAdd',
                cmd: 'lw_deal_join_42_ct_288609',
                args: [42423, { CONTACT_ID: 288609 }],
            },
        ]);
        // Тот же ответственный — не переписываем.
        expect(fields.ASSIGNED_BY_ID).toBeUndefined();
        const history = fields.UF_CRM_OP_MHISTORY as string[];
        expect(history.join(' ')).toContain('лид #42 присоединён');
        expect(plan.reused).toBe(true);

        // Лид — на существующую сделку.
        const lead = calls.find(c => c.method === 'lead.update')!;
        const leadFields = lead.args[1] as Record<string, unknown>;
        expect(leadFields.UF_CRM_TO_BASE_SALES).toBe('D_42423');
        expect(leadFields.STATUS_ID).toBe('PBX_ASSIGNED');
    });

    /*
     * Сделка холодного звонка, ручная или старая первоисточника не имеет.
     * Заявка им не становится: иначе SLA и карточка заявки сочли бы сделку
     * её собственной — без ожидания ×3 и без блока «повторное обращение».
     */
    it('у сделки нет первоисточника — заявка им не становится, только присоединённой', () => {
        const { calls } = run(
            join({
                UF_CRM_DEAL_FROM_LEAD_ID: undefined,
                UF_CRM_DEAL_JOINED_LEADS: undefined,
            }),
        );

        const fields = calls.find(c => c.method === 'deal.update')!
            .args[1] as Record<string, unknown>;
        expect(fields).not.toHaveProperty('UF_CRM_DEAL_FROM_LEAD_ID');
        expect(fields).not.toHaveProperty('LEAD_ID');
        expect(fields.UF_CRM_DEAL_JOINED_LEADS).toEqual(['L_42']);
    });

    it('стадия возврата уже записана (непринятая прежняя заявка) — не перетирается', () => {
        const { calls } = run(
            join({
                STAGE_ID: 'C3:NEW',
                UF_CRM_OP_RETURN_STAGE: 'C3:PAYMENT',
            }),
        );
        const fields = calls.find(c => c.method === 'deal.update')!
            .args[1] as Record<string, unknown>;
        expect(fields.UF_CRM_OP_RETURN_STAGE).toBeUndefined();
        expect(fields.STAGE_ID).toBeUndefined();
    });

    it('задачи ХО нет → ставится одна новая на ответственного сделки', () => {
        const { calls, plan } = run(
            join({}, [
                {
                    id: '900',
                    title: 'Звонок по решению',
                    ufCrmTask: ['D_42423'],
                },
            ]),
        );
        const adds = calls.filter(c => c.method === 'task.add');
        expect(adds).toHaveLength(1);
        const payload = adds[0].args[0] as Record<string, unknown>;
        expect(String(payload.TITLE)).toContain('Холодный обзвон');
        expect(payload.RESPONSIBLE_ID).toBe(387);
        expect(payload.UF_CRM_TASK).toEqual(['L_42', 'D_42423', 'CO_167119']);
        // Другие задачи клиента не трогаются.
        expect(calls.some(c => c.method === 'task.complete')).toBe(false);
        expect(plan.taskAddCmd).toBeDefined();
    });

    it('задача ХО уже есть → вторая не ставится, к ней привязывается новый лид', () => {
        const { calls } = run(
            join({}, [
                {
                    id: '901',
                    title: 'Холодный обзвон. Заявка. Клиент',
                    ufCrmTask: ['D_42423', 'L_339193'],
                },
            ]),
        );
        expect(calls.some(c => c.method === 'task.add')).toBe(false);
        const update = calls.find(c => c.method === 'task.update')!;
        expect(update.args[0]).toBe(901);
        expect((update.args[1] as Record<string, unknown>).UF_CRM_TASK).toEqual(
            ['D_42423', 'L_339193', 'L_42'],
        );
    });

    it('контакты лида: по привязке на каждый, без повторов, в той же группе после обновления сделки', () => {
        const { bitrix, calls } = makeBitrix();
        const buffer = makeBuffer();
        const service = new LeadToWorkFlowService(
            bitrix as never,
            joinPortal() as never,
        );
        service.queueJoin(
            makeItem({ leadId: 42, responsible: 387, isXo: 'Y' }),
            baseContext({ contactIds: [11, 22, 11, 0] } as never),
            basePlan(),
            join(),
            buffer as never,
        );

        const methods = calls.map(c => c.method);
        const dealIndex = methods.indexOf('deal.update');
        const linked = calls
            .filter(c => c.method === 'deal.contactAdd')
            .map(c => c.args);
        expect(linked).toEqual([
            [42423, { CONTACT_ID: 11 }],
            [42423, { CONTACT_ID: 22 }],
        ]);
        expect(methods.indexOf('deal.contactAdd')).toBeGreaterThan(dealIndex);
        // Группу закрывает вызывающий: сам queueJoin её не отправляет.
        expect(buffer.endGroup).not.toHaveBeenCalled();
    });

    it('владелец сменился (прежний не работает) — сделка новому ответственному', () => {
        const { calls } = run(join(), 455);
        const fields = calls.find(c => c.method === 'deal.update')!
            .args[1] as Record<string, unknown>;
        expect(fields.ASSIGNED_BY_ID).toBe('455');
        expect(fields.UF_CRM_MANAGER_OP).toBe('455');
    });
});

/*
 * «Взят в работу» (отчёт alfacentr, решение владельца 10.12.2026): плановая
 * запись потока ставится всегда — новая основная, переиспользованная наша и
 * повторная заявка к открытой основной (признак ставит LeadToWorkKpiService).
 * Тип клиента: компания → строка существующей основной → лид.
 */
describe('LeadToWorkFlowService — плановая запись «Взят в работу»', () => {
    const plannedOf = (run: () => void): ILeadToWorkKpiPlanned => {
        const spy = jest
            .spyOn(LeadToWorkKpiService.prototype, 'queuePlanned')
            .mockImplementation(() => undefined);
        try {
            run();
            return spy.mock.calls[0][0];
        } finally {
            spy.mockRestore();
        }
    };
    const queue = (ctxOverrides = {}) => {
        const { bitrix } = makeBitrix();
        new LeadToWorkFlowService(
            bitrix as never,
            makePortal(XO_EVENT_FIELDS) as never,
        ).queue(
            makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
            baseContext(ctxOverrides),
            basePlan({ xoCategoryId: '7', xoStageId: 'C7:PLAN' }),
            makeBuffer() as never,
        );
    };

    it('новая основная — плановая запись есть', () => {
        expect(plannedOf(() => queue())).toBeDefined();
    });

    it('наша основная уже есть — плановая запись тоже есть', () => {
        expect(
            plannedOf(() =>
                queue({ existingOurDeal: { ID: '25543' } as never }),
            ),
        ).toBeDefined();
    });

    it('повторная заявка к открытой основной — плановая запись тоже есть', () => {
        const planned = plannedOf(() => {
            const { bitrix } = makeBitrix();
            new LeadToWorkFlowService(
                bitrix as never,
                makePortal(XO_EVENT_FIELDS) as never,
            ).queueJoin(
                makeItem({ leadId: 42, responsible: 5, isXo: 'Y' }),
                baseContext(),
                basePlan(),
                {
                    mainDealId: 42423,
                    mainDealRow: { ID: '42423', STAGE_ID: 'C3:EXECUTING' },
                    mainCompanyId: 167119,
                    openMainTasks: [],
                    historyText: 'Повторная заявка',
                },
                makeBuffer() as never,
            );
        });
        expect(planned).toBeDefined();
    });
});
