import { BitrixService } from '@/modules/bitrix';
import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { CallingCurrentTaskDto } from '../../dto/calling-event.dto';
import { CallEventContext, clientBindings } from '../../lib/call-event.context';
import { toShortDateTime } from '../../lib/service-dates.util';
import { ReportCommand } from './report-command.type';

const NOT_SPECIFIED = 'Не указано';

/** Текущая задача: комментарий, затем завершение или новый срок. */
const currentTaskCommands = (
    bitrix: BitrixService,
    { report, managerId, deadline, isNewTask }: CallEventContext,
    { id }: CallingCurrentTaskDto,
): ReportCommand[] => {
    const comment = report.description.trim();
    const closing: ReportCommand =
        deadline && !isNewTask
            ? {
                  cmd: 'task_move',
                  subject: `новый срок задачи ${id}`,
                  done: `↪️ задача ${id}: дедлайн → ${toShortDateTime(deadline)}`,
                  queue: () =>
                      bitrix.batch.task.update('task_move', id, {
                          DEADLINE: deadline.toFutureTaskDeadline(),
                      }),
              }
            : {
                  cmd: 'task_complete',
                  subject: `завершение задачи ${id}`,
                  done: `☑️ задача ${id} завершена`,
                  queue: () => bitrix.batch.task.complete('task_complete', id),
              };
    if (!comment) return [closing];
    return [
        {
            cmd: 'task_comment',
            subject: `комментарий к задаче ${id}`,
            queue: () =>
                bitrix.batch.task.commentAdd('task_comment', id, {
                    AUTHOR_ID: managerId,
                    POST_MESSAGE: toBatchSafeText(comment),
                }),
        },
        closing,
    ];
};

const newTaskCommand = (
    bitrix: BitrixService,
    ctx: CallEventContext,
    deadline: BitrixDateTime,
): ReportCommand => {
    const { plan, report, taskGroupId } = ctx;
    const { type, initiative } = plan.communication;
    const typeName = plan.type.current.name;
    const description =
        `Инициатива: ${initiative?.name ?? NOT_SPECIFIED}\n` +
        `Тип коммуникации: ${type?.name ?? NOT_SPECIFIED}\n\n` +
        report.description;
    return {
        cmd: 'task_new',
        subject: `новая задача «${typeName}»`,
        done: `🗓 создана задача: ${typeName} до ${toShortDateTime(deadline)}`,
        queue: () =>
            bitrix.batch.task.add('task_new', {
                TITLE: toBatchSafeText(`${typeName}: ${plan.name}`),
                DESCRIPTION: toBatchSafeText(description),
                DEADLINE: deadline.toFutureTaskDeadline(),
                UF_CRM_TASK: clientBindings(ctx, plan.contact?.ID),
                CREATED_BY: plan.createdBy.ID,
                RESPONSIBLE_ID: plan.responsibility.ID,
                GROUP_ID: taskGroupId,
            }),
    };
};

/** Команды задач: сначала закрываем текущую, потом ставим новую. */
export const taskCommands = (
    bitrix: BitrixService,
    ctx: CallEventContext,
): ReportCommand[] => [
    ...(ctx.task ? currentTaskCommands(bitrix, ctx, ctx.task) : []),
    ...(ctx.deadline && ctx.isNewTask
        ? [newTaskCommand(bitrix, ctx, ctx.deadline)]
        : []),
];
