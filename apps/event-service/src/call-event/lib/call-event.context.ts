import {
    mergeTaskCrmBindings,
    taskCrmBinding,
} from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { requireOrkHistoryList } from '../../ork-history';
import {
    CallingCurrentTaskDto,
    CallingEventDto,
} from '../dto/calling-event.dto';
import { CallEvent } from '../types/call-event.type';
import {
    CallingResultStatus,
    collectCallingResultWorklist,
    ICallingResultWorkItem,
} from '../types/calling-event.enum';

/** Событие звонка, разобранное один раз для всех шагов обработки. */
export interface CallEventContext {
    /** Ключ события — для кодов строк «ОРК История». */
    key: string;
    domain: string;
    portal: PortalModel;
    list: IPBXList;
    receivedAt: BitrixDateTime;
    companyId: number;
    /** Сделка, по которой отчитались; 0 — без сделки. */
    dealId: number;
    managerId: number;
    /** Группа новых задач; нет ни в событии, ни в админке — без группы. */
    taskGroupId?: number;
    report: CallingEventDto['report'];
    plan: CallingEventDto['plan'];
    /** Срок плана; `null` — план выключен. */
    deadline: BitrixDateTime | null;
    /** Задача, по которой отчитались; `null` — отчёт без задачи. */
    task: CallingCurrentTaskDto | null;
    isNoResult: boolean;
    /** По плану ставится новая задача; иначе его срок получает текущая. */
    isNewTask: boolean;
    /** Сделано сверх задачи: пара строк «Запланирован» и «Состоялся». */
    spontaneous: ICallingResultWorkItem[];
}

/** Компания, по которой отчитались; 0 — не указана. */
export const eventCompanyId = ({ bx, placement }: CallingEventDto): number =>
    bx.companyId || placement.options.ID;

export const createCallEventContext = (
    { dto, key, receivedAt }: CallEvent,
    portal: PortalModel,
): CallEventContext => {
    const { bx, report, plan } = dto;
    const companyId = eventCompanyId(dto);
    if (!companyId) throw new Error('в событии нет компании');

    const timezone = portal.getTimezone();
    const task = dto.currentTask ?? null;
    const isNoResult = report.resultStatus === CallingResultStatus.noresult;
    return {
        key,
        domain: dto.domain,
        portal,
        list: requireOrkHistoryList(portal),
        receivedAt: BitrixDateTime.fromInstant(receivedAt, timezone),
        companyId,
        dealId: bx.dealId ?? 0,
        managerId: dto.departament.currentUser.ID,
        // Группа из приложения главнее: по ней же оно показывает задачи.
        taskGroupId:
            bx.taskGroupId || portal.getCallingGroupByCode('service')?.bitrixId,
        report,
        plan,
        deadline: plan.isActive
            ? BitrixDateTime.fromPortalInput(plan.deadline, timezone)
            : null,
        task,
        isNoResult,
        isNewTask: plan.isActive && !isNoResult && !plan.isExpired,
        spontaneous: collectCallingResultWorklist(
            report.results,
            report.spontaneous,
            task?.eventType,
        ),
    };
};

/** Привязки CRM события: компания, сделка и контакт, если они есть. */
export const clientBindings = (
    { companyId, dealId }: CallEventContext,
    contactId?: number,
): string[] =>
    mergeTaskCrmBindings(
        [taskCrmBinding('COMPANY', companyId)],
        dealId ? [taskCrmBinding('DEAL', dealId)] : [],
        contactId ? [taskCrmBinding('CONTACT', contactId)] : [],
    );
