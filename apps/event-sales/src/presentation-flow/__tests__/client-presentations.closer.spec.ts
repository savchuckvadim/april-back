import { ClientPresentationsCloser } from '../services/client-presentations.closer';
import { PresentationFlowRun } from '../types/presentation-flow-run.type';
import { PRESENTATION_OUTCOME } from '../lib/presentation-outcome';

/**
 * Отказ по клиенту доводит до «Презентация не состоялась» все его ещё
 * открытые презентации основной сделки — сделки «ОП Презентации» и элементы
 * смарта зеркально (garantservisvoronezh, 99805 и 126337, 02.12.2026: отказ
 * кнопкой в шапке оставлял презентацию висеть «Запланирована»/«Перенос»).
 */

const INFO = {
    entityTypeId: 1062,
    ufKeyByCode: {
        PRES_BASE_DEAL: 'ufCrm11BaseDeal',
        PRES_RESULT: 'ufCrm11Result',
        PRES_COMMENTS: 'ufCrm11Comments',
    },
    enumItems: {
        PRES_RESULT: [
            { id: 301, code: 'pres_res_done', value: 'Состоялась' },
            { id: 302, code: 'pres_res_noresult', value: 'Не состоялась' },
        ],
    },
    stageIdByCode: {
        pres_new: 'DT1062_29:NEW',
        pres_approve: 'DT1062_29:APPROVE',
        pres_plan: 'DT1062_29:PLAN',
        pres_pending: 'DT1062_29:PENDING',
        pres_noresult: 'DT1062_29:NORESULT',
    },
};

const PRES_CATEGORY = {
    bitrixId: 35,
    stages: [
        { code: 'spres_plan', bitrixId: 'PLAN' },
        { code: 'spres_pending', bitrixId: 'PENDING' },
        { code: 'spres_success', bitrixId: 'SUCCESS' },
        { code: 'spres_noresult', bitrixId: 'NORESULT' },
        { code: 'spres_fail', bitrixId: 'FAIL' },
    ],
};

const makeRun = (over: {
    baseDealId?: number | null;
    deals?: Array<{ ID: string }>;
    items?: Array<Record<string, unknown>>;
    category?: typeof PRES_CATEGORY | null;
}) => {
    const dealFilters: Array<Record<string, unknown>> = [];
    const dealUpdates: Array<{ id: number; fields: Record<string, unknown> }> =
        [];
    const itemFilters: Array<Record<string, unknown>> = [];
    const itemUpdates: Array<{ id: number; fields: Record<string, unknown> }> =
        [];
    const bitrix = {
        deal: {
            all: (filter: Record<string, unknown>) => {
                dealFilters.push(filter);
                return Promise.resolve(over.deals ?? []);
            },
            update: (id: number, fields: Record<string, unknown>) => {
                dealUpdates.push({ id, fields });
                return Promise.resolve({ result: true });
            },
        },
        item: {
            listAll: (_type: string, filter: Record<string, unknown>) => {
                itemFilters.push(filter);
                return Promise.resolve(over.items ?? []);
            },
            update: (
                id: number,
                _type: never,
                fields: Record<string, unknown>,
            ) => {
                itemUpdates.push({ id, fields });
                return Promise.resolve({ result: true });
            },
        },
    };
    const portal = {
        getDealCategoryByCode: () =>
            over.category === undefined ? PRES_CATEGORY : over.category,
        getEntityFieldByCode: () => ({ bitrixId: 'TO_BASE_SALES' }),
    };
    const run = {
        bitrix,
        portal,
        info: INFO,
        job: {
            domain: 'garantservisvoronezh.bitrix24.ru',
            kind: 'close',
            outcome: PRESENTATION_OUTCOME.noresult,
            baseDealId: over.baseDealId === undefined ? 99805 : over.baseDealId,
        },
        tz: 'Europe/Moscow',
        now: '02.12.2026 10:56:57',
        itemFields: null,
    } as unknown as PresentationFlowRun;
    return { run, dealFilters, dealUpdates, itemFilters, itemUpdates };
};

describe('ClientPresentationsCloser', () => {
    it('открытые сделки презентаций основной → «не состоялась»', async () => {
        const { run, dealFilters, dealUpdates } = makeRun({
            deals: [{ ID: '99807' }],
        });

        await new ClientPresentationsCloser().close(run);

        // Только «Запланирована» и «Перенос»; ссылка — и голым id, и D_id.
        expect(dealFilters[0]).toEqual({
            CATEGORY_ID: '35',
            STAGE_ID: ['C35:PLAN', 'C35:PENDING'],
            UF_CRM_TO_BASE_SALES: ['99805', 'D_99805'],
        });
        expect(dealUpdates).toEqual([
            { id: 99807, fields: { STAGE_ID: 'C35:NORESULT' } },
        ]);
    });

    it('открытые элементы смарта ЭТОЙ основной → «не состоялась» с записью в ленте', async () => {
        const { run, itemFilters, itemUpdates } = makeRun({
            items: [
                {
                    id: 669,
                    ufCrm11BaseDeal: '99805',
                    ufCrm11Comments: [
                        '15.10.2026 17:47:25 План: открыть доступ',
                    ],
                },
                { id: 700, ufCrm11BaseDeal: '12345' },
            ],
        });

        const result = await new ClientPresentationsCloser().close(run);

        // Заявки ТМЦ («Заявка», «На согласовании») не трогаем.
        expect(itemFilters[0]).toEqual({
            stageId: ['DT1062_29:PLAN', 'DT1062_29:PENDING'],
        });
        expect(itemUpdates.map(update => update.id)).toEqual([669]);
        expect(itemUpdates[0].fields).toEqual({
            stageId: 'DT1062_29:NORESULT',
            ufCrm11Result: 302,
            ufCrm11Comments: [
                '02.12.2026 10:56:57 Отказ по клиенту: презентация не состоялась',
                '15.10.2026 17:47:25 План: открыть доступ',
            ],
        });
        expect(result).toEqual({ action: 'closed', elementId: 669 });
    });

    it('закрывать нечего — skipped', async () => {
        const { run, dealUpdates, itemUpdates } = makeRun({});

        const result = await new ClientPresentationsCloser().close(run);

        expect(result).toEqual({ action: 'skipped', elementId: null });
        expect(dealUpdates).toHaveLength(0);
        expect(itemUpdates).toHaveLength(0);
    });

    it('без основной сделки ничего не читает', async () => {
        const { run, dealFilters, itemFilters } = makeRun({ baseDealId: null });

        const result = await new ClientPresentationsCloser().close(run);

        expect(result.action).toBe('skipped');
        expect(dealFilters).toHaveLength(0);
        expect(itemFilters).toHaveLength(0);
    });

    it('воронки презентаций на портале нет — смарт всё равно закрывается', async () => {
        const { run, dealFilters, itemUpdates } = makeRun({
            category: null,
            items: [{ id: 669, ufCrm11BaseDeal: '99805' }],
        });

        await new ClientPresentationsCloser().close(run);

        expect(dealFilters).toHaveLength(0);
        expect(itemUpdates.map(update => update.id)).toEqual([669]);
    });
});
