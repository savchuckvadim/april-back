import {
    EnumOrkEventAction,
    EnumOrkEventCommunication,
    EnumOrkEventInitiative,
    EnumOrkResultStatus,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { mergeTaskCrmBindings } from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { companyOnlyLinks, IOrkHistoryElementParams } from '../../ork-history';
import { CallingCurrentTaskDto } from '../dto/calling-event.dto';
import { ICallingResultWorkItem } from '../types/calling-event.enum';
import { CallEventContext, clientBindings } from './call-event.context';
import {
    orkCommunicationCode,
    orkEventTypeCode,
    orkInitiativeCode,
} from './ork-codes.util';

/** Строка «ОРК История» об этом событии. */
export interface ReportRow {
    params: IOrkHistoryElementParams;
    /** Как назвать строку в сообщении об ошибке. */
    subject: string;
    /** Строка сводки, когда запись дошла. */
    done?: string;
}

type RowDraft = Omit<ReportRow, 'params'> & {
    params: Omit<IOrkHistoryElementParams, 'date' | 'planDate' | 'comment'>;
};

const outgoingCall = {
    communicationCode: EnumOrkEventCommunication.ec_ork_call,
    initiativeCode: EnumOrkEventInitiative.ei_ork_outgoing,
};

const communicationCodes = ({
    type,
    initiative,
}: CallEventContext['report']['communication']) => ({
    communicationCode: orkCommunicationCode(type?.code),
    initiativeCode: orkInitiativeCode(initiative?.code),
});

/** Чем закончилась работа по задаче. */
const taskOutcome = ({
    isNoResult,
    deadline,
}: CallEventContext): {
    icon: string;
    label: string;
    codes: Pick<
        IOrkHistoryElementParams,
        'eventActionCode' | 'resultStatusCode'
    >;
} => {
    if (!isNoResult) {
        return {
            icon: '✅',
            label: ' Состоялся',
            codes: {
                eventActionCode: EnumOrkEventAction.ea_ork_done,
                resultStatusCode: EnumOrkResultStatus.ork_call_result_yes,
            },
        };
    }
    return deadline
        ? {
              icon: '↪️',
              label: '\nПеренос',
              codes: { eventActionCode: EnumOrkEventAction.ea_ork_pound },
          }
        : {
              icon: '❌',
              label: '\nНе состоялся',
              codes: {
                  eventActionCode: EnumOrkEventAction.ea_ork_act_noresult_fail,
              },
          };
};

const taskRow = (
    ctx: CallEventContext,
    task: CallingCurrentTaskDto,
): RowDraft => {
    const { icon, label, codes } = taskOutcome(ctx);
    const subject = `${task.type} ${label.trim()}`;
    const contactId = ctx.report.contact?.ID;
    return {
        subject,
        done: `${icon} ${subject}`,
        params: {
            ...codes,
            ...communicationCodes(ctx.report.communication),
            name: `${task.type}${label}`,
            eventTypeCode: orkEventTypeCode(task.eventType),
            responsibleId: task.responsibleId,
            crmLinks: mergeTaskCrmBindings(
                task.ufCrmTask,
                clientBindings(ctx, contactId),
            ),
            companyLink: companyOnlyLinks(task.ufCrmTask, ctx.companyId),
            contactId,
        },
    };
};

const planRow = (ctx: CallEventContext): RowDraft => {
    const { plan, task, companyId } = ctx;
    const { name, code } = plan.type.current;
    return {
        subject: `${name} Запланирован`,
        done: `📝 ${name} Запланирован`,
        params: {
            ...communicationCodes(plan.communication),
            name: `${name}\n Запланирован`,
            eventTypeCode: orkEventTypeCode(code),
            eventActionCode: EnumOrkEventAction.ea_ork_plan,
            responsibleId: plan.responsibility.ID,
            authorId: plan.createdBy.ID,
            crmLinks: mergeTaskCrmBindings(
                task?.ufCrmTask,
                clientBindings(ctx, plan.contact?.ID),
            ),
            companyLink: companyOnlyLinks(undefined, companyId),
            contactId: plan.contact?.ID,
        },
    };
};

/** Спонтанное событие — сразу пара строк: «Запланирован» и «Состоялся». */
const spontaneousRows = (
    ctx: CallEventContext,
    { name, code, legacy }: ICallingResultWorkItem,
): RowDraft[] => {
    const row = (label: string, eventActionCode: EnumOrkEventAction) => ({
        subject: `${name} ${label}`,
        params: {
            ...(legacy
                ? outgoingCall
                : communicationCodes(ctx.report.communication)),
            name: `${name}\n ${label}`,
            eventTypeCode: orkEventTypeCode(code),
            eventActionCode,
            responsibleId: ctx.plan.responsibility.ID || ctx.managerId,
            authorId: ctx.managerId,
            crmLinks: clientBindings(ctx),
            companyLink: companyOnlyLinks(undefined, ctx.companyId),
            contactId: ctx.report.contact?.ID,
        },
    });
    return [
        row('Запланирован', EnumOrkEventAction.ea_ork_plan),
        {
            ...row('Состоялся', EnumOrkEventAction.ea_ork_done),
            done: `⚡ спонтанно: ${name} (Запланирован + Состоялся)`,
        },
    ];
};

/**
 * Все строки события по порядку: текущая задача, новый план, спонтанные.
 * Время соседних строк отличается на секунду — так виден их порядок.
 */
export const buildReportRows = (ctx: CallEventContext): ReportRow[] => {
    const drafts = [
        ...(ctx.task ? [taskRow(ctx, ctx.task)] : []),
        ...(ctx.isNewTask ? [planRow(ctx)] : []),
        ...ctx.spontaneous.flatMap(item => spontaneousRows(ctx, item)),
    ];
    return drafts.map((draft, index) => ({
        ...draft,
        params: {
            ...draft.params,
            date: BitrixDateTime.fromInstant(
                ctx.receivedAt.toDayjs().add(index, 'second'),
                ctx.receivedAt.getPortalTimezone(),
            ).toCrmDateTime(),
            planDate: ctx.deadline?.toCrmDateTime() ?? '',
            comment: ctx.report.description,
        },
    }));
};
