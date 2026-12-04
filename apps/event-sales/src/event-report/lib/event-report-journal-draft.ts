import {
    EventReportJournalContact,
    EventReportJournalDraft,
    EventReportJournalPerson,
    EventReportJournalPlan,
    EventReportJournalSummary,
    withoutSecrets,
} from '@lib/event-report-flow';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';
import { ContactDto } from '../dto/event-sale-flow/contact.dto';
import {
    EnumEventItemResultType,
    EnumWorkStatusCode,
} from '../types/report-types';
import { eventFlowSubjectOf } from '../services/flow-guard/event-flow-subject';
import { isTmcReport } from '../../event-report-tmc/lib/is-tmc-report';

/** Итог разговора словами — как его выбирает менеджер во фрейме. */
const RESULT_NAME: Readonly<Record<EnumEventItemResultType, string>> = {
    [EnumEventItemResultType.RESULT]: 'Результативный',
    [EnumEventItemResultType.NORESULT]: 'Нерезультативный',
    [EnumEventItemResultType.EXPIRED]: 'Перенос',
    [EnumEventItemResultType.NEW]: 'Новое событие',
    [EnumEventItemResultType.CANCEL]: 'Отмена события',
};

const positiveId = (raw: unknown): number | null => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const text = (raw: unknown): string | null =>
    typeof raw === 'string' && raw.trim() ? raw.trim() : null;

const personOf = (
    raw: { ID?: number; NAME?: string } | undefined,
): EventReportJournalPerson | null => {
    const id = positiveId(raw?.ID);
    return id ? { id, name: text(raw?.NAME) } : null;
};

const contactOf = (
    contact: ContactDto | null | undefined,
): EventReportJournalContact | null => {
    if (!contact) return null;
    const name =
        [contact.LAST_NAME, contact.NAME, contact.SECOND_NAME]
            .map(text)
            .filter((part): part is string => !!part)
            .join(' ') || null;
    const phones = (contact.PHONE ?? [])
        .map(phone => text(phone?.VALUE))
        .filter((phone): phone is string => !!phone);
    const id = positiveId(contact.ID);
    return id || name || phones.length ? { id, name, phones } : null;
};

const resultOf = (dto: EventSalesFlowDto): string | null => {
    const report = dto.report;
    if (!report) return null;
    if (report.isNoCall) return 'Недозвон';
    const status = report.resultStatus;
    if (!status) return null;
    const name = RESULT_NAME[status] ?? status;
    const reason =
        status === EnumEventItemResultType.NORESULT
            ? text(report.noresultReason?.current?.name)
            : null;
    return reason ? `${name}: ${reason}` : name;
};

const planOf = (dto: EventSalesFlowDto): EventReportJournalPlan | null => {
    const plan = dto.plan;
    if (!plan || (!plan.isActive && !plan.isPlanned)) return null;
    return {
        type: text(plan.type?.current?.name),
        name: text(plan.name),
        deadline: text(plan.deadline),
        responsibleId: positiveId(plan.responsibility?.ID),
        contact: contactOf(plan.contact),
    };
};

/** Что выбрал менеджер — словами, для ручного восстановления отчёта. */
export const eventReportJournalSummary = (
    dto: EventSalesFlowDto,
): EventReportJournalSummary => {
    const report = dto.report;
    const isFail =
        report?.workStatus?.current?.code === EnumWorkStatusCode.fail;
    return {
        result: resultOf(dto),
        workStatus: text(report?.workStatus?.current?.name),
        failType: isFail ? text(report?.failType?.current?.name) : null,
        failReason: isFail ? text(report?.failReason?.current?.name) : null,
        comment: text(report?.description),
        contact: contactOf(report?.contact),
        plan: planOf(dto),
        presentationDone: Boolean(dto.presentation?.isPresentationDone),
        unplannedPresentation: Boolean(
            dto.presentation?.isUnplannedPresentation,
        ),
        department: isTmcReport(dto)
            ? (text(dto.departament?.mode?.name) ?? 'Менеджер ТМЦ')
            : null,
    };
};

/**
 * Запись журнала при приёме отчёта: тело целиком (без секретов), кто
 * отправил, по кому, что выбрал менеджер и предмет замка дела — по нему
 * «Повторить» из админки займёт дело, не разбирая отчёт заново.
 */
export const eventReportJournalDraft = (
    dto: EventSalesFlowDto,
    operationId: string,
    receivedAt: string,
): EventReportJournalDraft => ({
    domain: dto.domain,
    operationId,
    receivedAt,
    dto: withoutSecrets(dto),
    sender: {
        employeeId: positiveId(dto.plan?.responsibility?.ID),
        authorId: positiveId(dto.plan?.createdBy?.ID),
        actingManager: personOf(dto.actingManager),
        impersonatedBy: personOf(dto.impersonatedBy),
    },
    client: {
        companyId: positiveId(dto.context?.companyId),
        dealId: positiveId(dto.context?.dealId),
        leadId: positiveId(dto.context?.leadId),
        taskId: positiveId(dto.currentTask?.id),
        taskTitle: text(dto.currentTask?.title) ?? text(dto.currentTask?.name),
    },
    summary: eventReportJournalSummary(dto),
    lockSubject: eventFlowSubjectOf(dto),
});
