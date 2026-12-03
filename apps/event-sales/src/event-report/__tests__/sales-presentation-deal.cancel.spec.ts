import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { EventReportContext } from '../services/context/event-report.context';
import { SalesPresentationDealService } from '../services/deal/sales-presentation-deal.service';

/**
 * Отменённая презентация: по задаче-презентации отчитались результатом, но
 * сняли отметку «Презентация проведена» — фронт шлёт отчёт звонком с
 * `isPresentationCanceled`. Сделка «ОП Презентации» уходит в «Презентация
 * не состоялась», а не в «Отказ после презентации»: та стадия врала, что
 * презентация была (garantservisvoronezh, сделка 129003, 02.12.2026).
 */
dayjs.extend(utc);
dayjs.extend(timezone);

const portal = {
    getTimezone: () => 'Europe/Moscow',
    getEntityFieldByCode: () => undefined,
    getFieldBitrixId: () => '',
    getPortal: () => ({ domain: 'd.b24.ru' }),
    getDealCategoryByCode: () => ({
        bitrixId: '35',
        stages: [
            { code: 'spres_plan', bitrixId: 'PLAN' },
            { code: 'spres_pending', bitrixId: 'PENDING' },
            { code: 'spres_success', bitrixId: 'DONE' },
            { code: 'spres_noresult', bitrixId: 'APOLOGY' },
            { code: 'spres_fail', bitrixId: 'FAIL' },
        ],
    }),
};

const run = (workStatus: string) => {
    const calls: { method: string; cmd: string; args: unknown[] }[] = [];
    const record =
        (method: string) =>
        (cmd: string, ...args: unknown[]) =>
            calls.push({ method, cmd, args });
    const bitrix = {
        batch: { deal: { set: record('set'), update: record('update') } },
    };
    const ctx = new EventReportContext(
        {
            currentTask: {
                eventType: 'warm',
                name: 'напомнить о себе',
                isPresentationCanceled: true,
            },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: workStatus } },
            },
        } as never,
        portal as never,
        {
            entityType: 'company',
            entityId: 7,
            company: { ID: '7' },
            currentPresDeal: { ID: '129003' },
        } as never,
        new Date('2026-12-02T09:41:00.000Z'),
    );
    new SalesPresentationDealService(bitrix as never, portal as never).queue(
        ctx,
        '128995',
    );
    return calls;
};

describe('SalesPresentationDealService — отменённая презентация', () => {
    it('разговор состоялся, презентации не было — «не состоялась», а не «отказ после презентации»', () => {
        expect(run('inJob')).toEqual([
            {
                method: 'update',
                cmd: 'cancel_pres_deal_129003',
                args: [129003, { STAGE_ID: 'C35:APOLOGY' }],
            },
        ]);
    });

    it('отмена вместе с отказом клиента — тоже «не состоялась»', () => {
        expect(run('fail')).toEqual([
            expect.objectContaining({
                cmd: 'cancel_pres_deal_129003',
                args: [129003, { STAGE_ID: 'C35:APOLOGY' }],
            }),
        ]);
    });
});
