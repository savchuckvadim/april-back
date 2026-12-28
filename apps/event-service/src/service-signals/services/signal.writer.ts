import { BitrixService } from '@/modules/bitrix';
import {
    mergeTaskCrmBindings,
    taskCrmBinding,
} from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import {
    EnumOrkEventAction,
    EnumOrkEventCommunication,
    EnumOrkEventGoal,
    EnumOrkEventInitiative,
    EnumOrkEventType,
    EnumOrkResultStatus,
    EnumOrkWorkStatus,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    companyOnlyLinks,
    IOrkHistoryElementParams,
    isoToCrmDateTime,
    isRowAlreadyWritten,
    OrkHistoryRowWriter,
} from '../../ork-history';
import {
    BatchCommand,
    sendIndependentBatch,
} from '../../shared/batch/strict-batch';
import { SIGNAL_LINKS_GRACE_MS } from '../consts/service-signals.const';
import { FailedSignal, LinkedSignal } from '../types/service-signal.type';
import { signalRowKey } from './processed-signals.reader';

/** Ошибки по номеру задачи. */
type TaskErrors = ReadonlyMap<number, string>;

/** Команда пачки и задача, к которой она относится. */
interface SignalCommand extends BatchCommand {
    taskId: number;
}

export interface SignalWriteOutcome {
    written: LinkedSignal[];
    failed: FailedSignal[];
}

/**
 * Записывает сигналы: сначала связи задач, потом строки «Создан». Строка —
 * отметка «обработано», поэтому идёт последней: что не дошло, повторит
 * следующий запуск.
 */
export class SignalWriter {
    private readonly rows: OrkHistoryRowWriter;

    constructor(
        private readonly bitrix: BitrixService,
        list: IPBXList,
    ) {
        this.rows = new OrkHistoryRowWriter(bitrix, list);
    }

    async write(
        signals: readonly LinkedSignal[],
        now: Date,
    ): Promise<SignalWriteOutcome> {
        const linkErrors = await this.bindTasks(signals);
        const ready = signals.filter(
            signal =>
                !linkErrors.has(signal.taskId) ||
                now.getTime() - Date.parse(signal.createdDate) >
                    SIGNAL_LINKS_GRACE_MS,
        );
        const rowErrors = await this.addRows(ready);

        const outcome: SignalWriteOutcome = { written: [], failed: [] };
        for (const signal of signals) {
            const linkError = linkErrors.get(signal.taskId);
            const error = ready.includes(signal)
                ? rowErrors.get(signal.taskId)
                : linkError;
            if (error === undefined) {
                outcome.written.push({ ...signal, linkError });
            } else {
                outcome.failed.push({ ...signal, error });
            }
        }
        return outcome;
    }

    /** Дополняет привязки задач найденными сделкой и контактом. */
    private async bindTasks(
        signals: readonly LinkedSignal[],
    ): Promise<TaskErrors> {
        const commands: SignalCommand[] = [];
        for (const { taskId, links, dealId, contactId } of signals) {
            const merged = mergeTaskCrmBindings(
                links,
                dealId ? [taskCrmBinding('DEAL', dealId)] : [],
                contactId ? [taskCrmBinding('CONTACT', contactId)] : [],
            );
            if (merged.length === links.length) continue;
            const cmd = `bind_${taskId}`;
            commands.push({
                cmd,
                taskId,
                queue: () =>
                    this.bitrix.batch.task.update(cmd, taskId, {
                        UF_CRM_TASK: merged,
                    }),
            });
        }
        const errors = new Map(await this.send(commands));
        // Связи не прочитались — это тоже «ещё не готово».
        for (const { taskId, linkError } of signals) {
            if (linkError) errors.set(taskId, linkError);
        }
        return errors;
    }

    private addRows(signals: readonly LinkedSignal[]): Promise<TaskErrors> {
        return this.send(
            signals.map(signal => ({
                taskId: signal.taskId,
                ...this.rows.add(
                    `row_${signal.taskId}`,
                    signalRowKey(signal.taskId),
                    this.rowParams(signal),
                ),
            })),
        );
    }

    /** Отправляет команды; «такая строка уже есть» — не ошибка. */
    private async send(
        commands: readonly SignalCommand[],
    ): Promise<TaskErrors> {
        const { failures } = await sendIndependentBatch(this.bitrix, commands);
        const errors = new Map(
            failures
                .filter(failure => !isRowAlreadyWritten(failure))
                .map(({ cmd, text }) => [cmd, text]),
        );
        return new Map(
            commands.flatMap(({ cmd, taskId }) => {
                const error = errors.get(cmd);
                return error === undefined ? [] : [[taskId, error] as const];
            }),
        );
    }

    /** Поля строки — те же, что писал старый обработчик. */
    private rowParams(signal: LinkedSignal): IOrkHistoryElementParams {
        const company = companyOnlyLinks(signal.links, signal.companyId);
        const deal = signal.dealId
            ? [taskCrmBinding('DEAL', signal.dealId)]
            : [];
        return {
            name: signal.title,
            comment: signal.title,
            eventTypeCode: EnumOrkEventType.et_ork_signal,
            eventActionCode: EnumOrkEventAction.ea_ork_act_create,
            communicationCode: EnumOrkEventCommunication.ec_ork_signal,
            initiativeCode: EnumOrkEventInitiative.ei_ork_incoming,
            goalCode: EnumOrkEventGoal.eg_ork_signal,
            workStatusCode: EnumOrkWorkStatus.ork_work_status_signal,
            resultStatusCode: EnumOrkResultStatus.ork_call_result_yes,
            responsibleId: signal.responsibleId || undefined,
            authorId: null,
            date: isoToCrmDateTime(signal.createdDate),
            planDate: isoToCrmDateTime(signal.deadline) || undefined,
            crmLinks: mergeTaskCrmBindings(company, deal),
            companyLink: company,
            contactId: signal.contactId ?? undefined,
            tagValue: signal.importance,
        };
    }
}
