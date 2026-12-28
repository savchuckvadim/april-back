import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    EnumOrkEventAction,
    EnumOrkEventCommunication,
    EnumOrkEventInitiative,
    EnumOrkEventType,
    EnumOrkResultStatus,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import {
    companyOnlyLinks,
    IOrkHistoryElementParams,
    isRowAlreadyWritten,
    OrkHistoryRowWriter,
} from '../../ork-history';
import { sendIndependentBatch } from '../../shared/batch/strict-batch';
import { SsRestoreSessionCandidate } from '../types/ss-restore.types';
import { SS_RESTORE_TAG } from '../lib/ss-restore.util';

export interface SsWriteOutcome {
    applied: { taskId: number; elementId: number | string }[];
    failed: { taskId: number; error: string }[];
    skippedAlreadyExists: number[];
}

/**
 * Запись восстановленных элементов «Сервисный сигнал Состоялся». Идемпотентно:
 * ELEMENT_CODE детерминирован (`…_ss_restore_<taskId>`), повторная попытка
 * получает ERROR_ELEMENT_ALREADY_EXISTS и трактуется как «уже восстановлено».
 */
export class SsRestoreWriter {
    private readonly logger = new Logger(SsRestoreWriter.name);
    private readonly rows: OrkHistoryRowWriter;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly list: IPBXList,
    ) {
        this.rows = new OrkHistoryRowWriter(bitrix, list);
    }

    async write(
        candidates: SsRestoreSessionCandidate[],
    ): Promise<SsWriteOutcome> {
        const outcome: SsWriteOutcome = {
            applied: [],
            failed: [],
            skippedAlreadyExists: [],
        };
        if (!candidates.length || !this.list.bitrixId) return outcome;

        const cmdToTask = new Map<string, number>();
        const commands = candidates.map(candidate => {
            const cmd = `restore_${candidate.taskId}`;
            cmdToTask.set(cmd, candidate.taskId);
            return this.rows.add(
                cmd,
                `ss_restore_${candidate.taskId}`,
                this.rowParams(candidate),
            );
        });

        // Недошедшая пачка — исключение: иначе оператор счёл бы строки записанными
        const { results, failures } = await sendIndependentBatch(
            this.bitrix,
            commands,
        );
        for (const [cmd, value] of results) {
            const taskId = cmdToTask.get(cmd);
            if (taskId === undefined) continue;
            outcome.applied.push({
                taskId,
                elementId: value as number | string,
            });
        }
        for (const failure of failures) {
            const taskId = cmdToTask.get(failure.cmd);
            if (taskId === undefined) continue;
            if (isRowAlreadyWritten(failure)) {
                outcome.skippedAlreadyExists.push(taskId);
            } else {
                outcome.failed.push({ taskId, error: failure.text });
            }
        }

        this.logger.log(
            `ss-restore: записано ${outcome.applied.length}, ` +
                `уже существовало ${outcome.skippedAlreadyExists.length}, ` +
                `ошибок ${outcome.failed.length}`,
        );
        return outcome;
    }

    private rowParams(
        candidate: SsRestoreSessionCandidate,
    ): IOrkHistoryElementParams {
        return {
            name: 'Сервисный сигнал Состоялся',
            eventTypeCode: EnumOrkEventType.et_ork_signal,
            eventActionCode: EnumOrkEventAction.ea_ork_done,
            communicationCode: EnumOrkEventCommunication.ec_ork_signal,
            initiativeCode: EnumOrkEventInitiative.ei_ork_incoming,
            resultStatusCode: EnumOrkResultStatus.ork_call_result_yes,
            responsibleId: candidate.responsibleId || undefined,
            date: candidate.elementDate,
            comment: candidate.comment,
            crmLinks: candidate.ufCrmTask,
            companyLink: companyOnlyLinks(
                candidate.ufCrmTask,
                candidate.companyId,
            ),
            contactId: candidate.contactId ?? undefined,
            tagValue: SS_RESTORE_TAG,
        };
    }
}
