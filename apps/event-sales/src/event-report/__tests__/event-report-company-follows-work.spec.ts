import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { EventReportContext } from '../services/context/event-report.context';
import { EventReportEntityFieldsModel } from '../services/entity/event-report-entity-fields.model';
import {
    EEventReportEntityType,
    EventReportEntityType,
} from '../services/init/event-report-init.types';

dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * Компания после отчёта переходит к ответственному работы — только если
 * портал этого хочет (report_takeover_company_follows_work, решение
 * владельца 14.12.2026: на alfacentr отчёт сотрудника ЦУП переводил
 * компанию на ответственного запланированного дела). Лид — всегда.
 */
const NOW = new Date('2026-12-14T09:00:00.000Z');
const PLAN_RESPONSIBLE = 622;

const portal = {
    getTimezone: () => 'Europe/Moscow',
    getPortal: () => ({ domain: 'd.b24.ru' }),
    getEntityFieldByCode: () => undefined,
    getFieldItemByCode: () => undefined,
};

const makeCtx = (companyFollowsWork: boolean) => {
    const ctx = new EventReportContext(
        {
            currentTask: { eventType: 'warm', name: 'ООО Ромашка' },
            plan: { responsibility: { ID: PLAN_RESPONSIBLE } },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
            },
        } as never,
        portal as never,
        {
            entityType: 'company',
            entityId: 431,
            lead: null,
            company: null,
            currentPresDeal: null,
        } as never,
        NOW,
    );
    ctx.setCompanyFollowsWork(companyFollowsWork);
    return ctx;
};

const fieldsOf = (ctx: EventReportContext, type: EventReportEntityType) =>
    new EventReportEntityFieldsModel(
        portal as never,
        ctx,
        type,
        null,
    ).toFields();

describe('Отчёт: ответственный компании и лида', () => {
    it('по умолчанию компания переходит к ответственному работы', () => {
        const out = fieldsOf(makeCtx(true), EEventReportEntityType.COMPANY);
        expect(out.ASSIGNED_BY_ID).toBe(PLAN_RESPONSIBLE);
    });

    it('настройка выключена — ответственного компании отчёт не трогает', () => {
        const out = fieldsOf(makeCtx(false), EEventReportEntityType.COMPANY);
        expect('ASSIGNED_BY_ID' in out).toBe(false);
    });

    it('лид переходит к ответственному работы и при выключенной настройке', () => {
        const out = fieldsOf(makeCtx(false), EEventReportEntityType.LEAD);
        expect(out.ASSIGNED_BY_ID).toBe(PLAN_RESPONSIBLE);
    });
});
