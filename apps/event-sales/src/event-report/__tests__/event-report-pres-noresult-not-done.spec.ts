import { EventReportContext } from '../services/context/event-report.context';
import { EventReportKpiPayloadBuilder } from '../services/kpi-list/event-report-kpi-payload.builder';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';
import {
    EnumEventItemResultType,
    EnumWorkStatusCode,
} from '../types/report-types';

/**
 * Нерезультативный отчёт по задаче-презентации — презентация НЕ проведена,
 * даже если фрейм прислал отметку «проведена» (garantservisvoronezh,
 * компания 57433, 14.12.2026: чип в форме «Нерезультативно» дал KPI
 * «Презентация состоялась», а сделка и смарт ушли в «Не состоялась»).
 */
const NOW = new Date('2026-12-14T11:24:28.000Z');

const makePortal = () => ({
    getTimezone: () => 'Europe/Moscow',
});

const makeCtx = (input: {
    reportEventType: string;
    resultStatus?: EnumEventItemResultType;
    isNoCall?: boolean;
    workStatus?: EnumWorkStatusCode;
    currentPresDeal?: { ID: string } | null;
}) =>
    new EventReportContext(
        {
            presentation: { isPresentationDone: true },
            currentTask: { eventType: input.reportEventType },
            report: {
                resultStatus: input.resultStatus,
                isNoCall: input.isNoCall ?? false,
                workStatus: {
                    current: {
                        code: input.workStatus ?? EnumWorkStatusCode.inJob,
                    },
                },
            },
        } as never,
        makePortal() as never,
        {
            entityType: 'deal',
            entityId: 25651,
            currentPresDeal:
                input.currentPresDeal === undefined
                    ? { ID: '137659' }
                    : input.currentPresDeal,
        } as never,
        NOW,
    );

const deals: DealFlowResult = {
    baseDealId: null,
    newPlanPresDealId: null,
    newUnplannedPresDealId: null,
};

const presentationDonePayloads = (ctx: EventReportContext) =>
    new EventReportKpiPayloadBuilder(makePortal() as never, ctx, deals)
        .buildAll()
        .filter(
            p =>
                p.items.event_type === 'presentation' &&
                p.items.event_action === 'done',
        );

describe('EventReportContext.isPresentationDone — нерезультативная задача-презентация', () => {
    it('«Нерезультативно» + отметка «проведена» → не проведена', () => {
        const ctx = makeCtx({
            reportEventType: 'presentation',
            resultStatus: EnumEventItemResultType.NORESULT,
        });
        expect(ctx.isPresentationDone).toBe(false);
        expect(ctx.isUnplannedPresentation).toBe(false);
    });

    it('без живой сделки презентации не превращается в спонтанную', () => {
        const ctx = makeCtx({
            reportEventType: 'presentation',
            resultStatus: EnumEventItemResultType.NORESULT,
            currentPresDeal: null,
        });
        expect(ctx.isUnplannedPresentation).toBe(false);
    });

    it('«Не очень» с переносом (план активен) + отметка → не проведена', () => {
        const ctx = new EventReportContext(
            {
                presentation: { isPresentationDone: true },
                currentTask: { eventType: 'presentation' },
                plan: { isActive: true },
                report: {
                    resultStatus: EnumEventItemResultType.NORESULT,
                    workStatus: { current: { code: EnumWorkStatusCode.inJob } },
                },
            } as never,
            makePortal() as never,
            { entityType: 'deal', entityId: 25651 } as never,
            NOW,
        );
        expect(ctx.isExpired).toBe(true);
        expect(ctx.isPresentationDone).toBe(false);
    });

    it('недозвон по задаче-презентации с отметкой → не проведена', () => {
        const ctx = makeCtx({
            reportEventType: 'presentation',
            isNoCall: true,
        });
        expect(ctx.isPresentationDone).toBe(false);
    });

    it('«Результативно» по задаче-презентации с отметкой → проведена', () => {
        const ctx = makeCtx({
            reportEventType: 'presentation',
            resultStatus: EnumEventItemResultType.RESULT,
        });
        expect(ctx.isPresentationDone).toBe(true);
    });

    it('спонтанная на непрезентационной задаче результатом не отменяется', () => {
        const ctx = makeCtx({
            reportEventType: 'xo',
            resultStatus: EnumEventItemResultType.NORESULT,
        });
        expect(ctx.isPresentationDone).toBe(true);
        expect(ctx.isUnplannedPresentation).toBe(true);
    });
});

describe('KPI — нерезультативная задача-презентация с отметкой «проведена»', () => {
    it('«Нерезультативно» + «Отказ»: записи «Презентация состоялась» нет, финал «Отказ» есть', () => {
        const ctx = makeCtx({
            reportEventType: 'presentation',
            resultStatus: EnumEventItemResultType.NORESULT,
            workStatus: EnumWorkStatusCode.fail,
        });
        const payloads = new EventReportKpiPayloadBuilder(
            makePortal() as never,
            ctx,
            deals,
        ).buildAll();

        expect(presentationDonePayloads(ctx)).toHaveLength(0);
        expect(payloads.some(p => p.items.event_type === 'ev_fail')).toBe(true);
    });

    it('«Результативно» по той же задаче — «Презентация состоялась» пишется', () => {
        const ctx = makeCtx({
            reportEventType: 'presentation',
            resultStatus: EnumEventItemResultType.RESULT,
        });
        expect(presentationDonePayloads(ctx)).toHaveLength(1);
    });
});
