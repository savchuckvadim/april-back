import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { EventReportContext } from '../services/context/event-report.context';
import { TmcDealService } from '../services/deal/tmc-deal.service';

/**
 * Сделка ТМЦ в отчёте отдела продаж (gsr): стадия идёт за презентацией,
 * ответственный — сотрудник ТМЦ, ссылки — на работу ОП.
 *
 * Эталон — старый `EventReportService` (ветка `tmc_base`): проведена →
 * «Презентация проведена» и при отказе клиента тоже; не состоялась с
 * отказом → «Презентация не состоялась»; перенос, недозвон, возврат в ТМЦ
 * сделку не двигают. Новое против старого: «не состоялась», клиент в работе,
 * новой даты нет → «Презентация не состоялась» (владелец, 29.12.2026).
 */
dayjs.extend(utc);
dayjs.extend(timezone);

const portal = {
    getTimezone: () => 'Europe/Moscow',
    getEntityFieldByCode: () => undefined,
    getFieldBitrixId: () => '',
    getPortal: () => ({ domain: 'gsr.bitrix24.ru' }),
    getDealCategoryByCode: () => ({
        bitrixId: '103',
        stages: [
            { code: 'sales_tmc_new', bitrixId: 'NEW' },
            { code: 'sales_tmc_plan', bitrixId: 'PLAN' },
            { code: 'sales_tmc_pending', bitrixId: 'PENDING' },
            { code: 'sales_tmc_pres_in_progress', bitrixId: 'IN_PROGRESS' },
            { code: 'sales_tmc_success', bitrixId: 'PRES_PLAN' },
            { code: 'sales_tmc_success', bitrixId: 'WON' },
            { code: 'sales_tmc_fail', bitrixId: 'LOSE' },
            { code: 'sales_tmc_noresult', bitrixId: 'APOLOGY' },
        ],
    }),
};

const TMC_EMPLOYEE = '611';
const OP_MANAGER = 35;
const TMC_DEAL = {
    ID: '216795',
    CATEGORY_ID: '103',
    STAGE_ID: 'C103:PRES_PLAN',
    ASSIGNED_BY_ID: TMC_EMPLOYEE,
    UF_CRM_TO_PRESENTATION_SALES: '700',
};

interface Case {
    /** Поля отчёта поверх «проведена, клиент в работе». */
    dto?: Record<string, unknown>;
    report?: Record<string, unknown>;
    plan?: Record<string, unknown> | null;
    init?: Record<string, unknown>;
    newPresDealRef?: string | null;
    baseDealRef?: string | null;
}

const run = ({
    dto = {},
    report = {},
    plan = null,
    init = {},
    newPresDealRef = null,
    baseDealRef = null,
}: Case) => {
    const updates: { cmd: string; id: number; fields: object }[] = [];
    const bitrix = {
        batch: {
            deal: {
                update: (cmd: string, id: number, fields: object) =>
                    updates.push({ cmd, id, fields }),
            },
        },
    };
    const ctx = new EventReportContext(
        {
            domain: 'gsr.bitrix24.ru',
            currentTask: { id: 1, eventType: 'presentation', name: 'Показ' },
            presentation: { isPresentationDone: true },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
                ...report,
            },
            ...(plan ? { plan } : {}),
            ...dto,
        } as never,
        portal as never,
        {
            entityType: 'company',
            entityId: 95857,
            company: { ID: '95857' },
            currentBaseDeal: { ID: '500', ASSIGNED_BY_ID: String(OP_MANAGER) },
            currentPresDeal: { ID: '700' },
            currentTmcDeal: null,
            currentTmcFromPresentation: TMC_DEAL,
            ...init,
        } as never,
        new Date('2026-12-29T09:00:00.000Z'),
    );
    new TmcDealService(bitrix as never, portal as never).queue(
        ctx,
        newPresDealRef,
        baseDealRef,
    );
    return updates;
};

const presentationPlan = {
    isPlanned: true,
    isActive: true,
    type: { current: { code: 'presentation', name: 'Презентация' } },
    name: 'Показ',
    deadline: '2027-01-12T12:00:00',
    responsibility: { ID: OP_MANAGER },
    createdBy: { ID: OP_MANAGER },
};
const stageOf = (updates: ReturnType<typeof run>): unknown =>
    updates.map(({ fields }) => (fields as { STAGE_ID?: string }).STAGE_ID);

const REFUSED = { workStatus: { current: { code: 'fail' } } };
const SOLD = { workStatus: { current: { code: 'success' } } };
const NOT_HELD = { resultStatus: 'noresult' };

describe('TmcDealService — итог презентации по заявке', () => {
    it.each<[string, Case, string]>([
        ['проведена, клиент в работе', {}, 'C103:WON'],
        ['проведена, клиент отказался', { report: REFUSED }, 'C103:WON'],
        ['продажа', { report: SOLD }, 'C103:WON'],
        [
            'продажа нерезультативным отчётом',
            { report: { ...SOLD, ...NOT_HELD } },
            'C103:WON',
        ],
        [
            'не состоялась, клиент отказался',
            { report: { ...REFUSED, ...NOT_HELD } },
            'C103:APOLOGY',
        ],
        [
            'не состоялась, клиент в работе, новой даты нет',
            { report: NOT_HELD },
            'C103:APOLOGY',
        ],
        [
            'отметку «проведена» сняли: фрейм шлёт отчёт-звонок',
            {
                dto: {
                    currentTask: {
                        id: 1,
                        eventType: 'warm',
                        isPresentationCanceled: true,
                    },
                },
            },
            'C103:APOLOGY',
        ],
    ])('%s → %s', (_name, input, stage) => {
        const updates = run(input);
        expect(stageOf(updates)).toEqual([stage]);
        expect(updates[0]).toMatchObject({
            cmd: 'close_tmc_216795',
            id: 216795,
        });
        expect(updates[0].fields).not.toHaveProperty('ASSIGNED_BY_ID');
    });

    it.each<[string, Case]>([
        [
            'перенос на другую дату',
            { report: NOT_HELD, plan: presentationPlan },
        ],
        ['недозвон', { report: { ...NOT_HELD, isNoCall: true } }],
        [
            'возврат в ТМЦ',
            { report: REFUSED, dto: { returnToTmc: { isActive: true } } },
        ],
        ['новое событие', { report: { resultStatus: 'new' } }],
        [
            'отчёт по звонку',
            { dto: { currentTask: { id: 1, eventType: 'warm' } } },
        ],
        [
            'презентация не по заявке ТМЦ',
            { init: { currentTmcFromPresentation: null } },
        ],
    ])('%s — сделку ТМЦ не трогает', (_name, input) => {
        expect(run(input)).toEqual([]);
    });

    it('проведена и сразу назначена следующая — заявка выполнена, к новой презентации не перевешивается', () => {
        const updates = run({
            plan: presentationPlan,
            newPresDealRef: '$result[set_pres_deal]',
            baseDealRef: '500',
            init: { currentTmcDeal: TMC_DEAL },
        });
        expect(stageOf(updates)).toEqual(['C103:WON']);
        expect(updates[0].fields).not.toHaveProperty(
            'UF_CRM_TO_PRESENTATION_SALES',
        );
    });
});

describe('TmcDealService — заявка согласована', () => {
    const approved: Case = {
        dto: { currentTask: undefined, presentation: undefined },
        report: { resultStatus: 'new' },
        plan: presentationPlan,
        init: { currentTmcFromPresentation: null, currentTmcDeal: TMC_DEAL },
        newPresDealRef: '$result[set_pres_deal]',
        baseDealRef: '$result[set_base_deal]',
    };

    it('стадия «Презентация назначена», ссылки на работу ОП, ответственный прежний', () => {
        const updates = run(approved);
        expect(updates).toHaveLength(1);
        expect(updates[0]).toMatchObject({
            cmd: 'update_tmc_to_pres_216795',
            id: 216795,
            fields: {
                CATEGORY_ID: '103',
                STAGE_ID: 'C103:PRES_PLAN',
                UF_CRM_TO_BASE_SALES: '$result[set_base_deal]',
                UF_CRM_TO_PRESENTATION_SALES: '$result[set_pres_deal]',
                UF_CRM_MANAGER_OP: String(OP_MANAGER),
                UF_CRM_LAST_PRES_DONE_RESPONSIBLE: String(OP_MANAGER),
            },
        });
        expect(updates[0].fields).not.toHaveProperty('ASSIGNED_BY_ID');
    });

    it('основная уже есть — ссылка на неё, даже если отчёт не передал ссылку', () => {
        const updates = run({ ...approved, baseDealRef: null });
        expect(updates[0].fields).toHaveProperty('UF_CRM_TO_BASE_SALES', '500');
    });

    it('основной нет — прежняя ссылка не затирается пустой', () => {
        const updates = run({
            ...approved,
            baseDealRef: null,
            init: { ...approved.init, currentBaseDeal: null },
        });
        expect(updates[0].fields).not.toHaveProperty('UF_CRM_TO_BASE_SALES');
    });

    it('сделки презентации нет — связывать не с чем', () => {
        expect(run({ ...approved, newPresDealRef: null })).toEqual([]);
    });
});
