import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TranscriptionStoreService } from '@lib/call-lib';
import {
    CallOperationStore,
    doneCallOperation,
    failedCallOperation,
    queuedCallOperation,
    runningCallOperation,
    type CallRetranscribeJobData,
    type CallRetranscribeResult,
    type CallRetranscribeSkip,
    type CallRetranscribeState,
} from '@lib/call-lib/call-report/call-catch-up';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { transcribeJobOptions } from '../scan/call-transcribe-job.util';
import { CallReportSettingsService } from '../services/call-report-settings.service';
import {
    isRowBusy,
    RETRANSCRIBE_REASONS,
    retranscribePayloadOf,
} from './call-retranscribe.util';

const FAILURE_MESSAGE =
    'Повторное распознавание не выполнено: сервер не справился. Подробности — в журнале сервера; повторите запуск позже.';

/**
 * Повторное распознавание звонков из админки (воркер event-sales). Для
 * каждой строки: проверка, что она принадлежит порталу запроса и это звонок
 * конвейера, и постановка задания TRANSCRIBE с флагом повторного
 * распознавания — запись скачивается и распознаётся заново, даже если строка
 * `done` с текстом. Дальше всё делает обычный конвейер: после УДАЧНОГО
 * нового распознавания старые классификация и разбор получают `superseded`,
 * затем классификация, разбор и карточка в Битриксе (обновляется по ключу
 * дела; карточки выключены на портале — без карточки и таймлайна сделки).
 * Не удалось — строка и её записи не меняются. Режим «только расшифровка»
 * (`textOnly`): после удачи разбор не замещается и не запускается, на него
 * ставится метка «расшифровка заменена» — обновит переразбор по списку.
 *
 * Итог операции — сколько строк поставлено и какие нет (с причиной словами);
 * само распознавание идёт позже, в очереди звонков. Счётчики стража Яндекса
 * и заглушек не сбрасываются. Отказ наружу не бросается: пишется в состояние.
 */
@Injectable()
export class CallRetranscribeUseCase {
    private readonly logger = new Logger(CallRetranscribeUseCase.name);

    constructor(
        private readonly store: CallOperationStore,
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly queueDispatcher: QueueDispatcherService,
        private readonly settingsService: CallReportSettingsService,
        private readonly configService: ConfigService,
    ) {}

    async execute(
        data: CallRetranscribeJobData,
    ): Promise<CallRetranscribeState> {
        const base =
            (await this.store.read<CallRetranscribeResult>(data.operationId)) ??
            queuedCallOperation<CallRetranscribeResult>(
                {
                    operationId: data.operationId,
                    kind: 'retranscribe',
                    domain: data.domain,
                },
                new Date(),
            );
        await this.store.write(runningCallOperation(base, new Date()));
        try {
            const result = await this.queueAll(data);
            return await this.store.write(
                doneCallOperation(base, result, new Date()),
            );
        } catch (error) {
            this.logger.warn(
                `Повторное распознавание ${data.domain} не выполнено: ${(error as Error).message}`,
            );
            return await this.store.write(
                failedCallOperation(base, FAILURE_MESSAGE, new Date()),
            );
        }
    }

    private async queueAll(
        data: CallRetranscribeJobData,
    ): Promise<CallRetranscribeResult> {
        const portal = await this.settingsService.resolve(data.domain);
        const skipped: CallRetranscribeSkip[] = [];
        let queued = 0;
        for (const transcriptionId of data.transcriptionIds) {
            const reason = await this.queueOne(
                data.domain,
                transcriptionId,
                portal.createSmartEnabled,
                data.textOnly === true,
            );
            if (reason) skipped.push({ transcriptionId, reason });
            else queued++;
        }
        this.logger.log(
            `Повторное распознавание ${data.domain}: поставлено ${queued} из ${data.transcriptionIds.length}`,
        );
        return {
            requested: data.transcriptionIds.length,
            queued,
            skipped,
        };
    }

    /** Одна строка: null — поставлена, иначе причина отказа словами. */
    private async queueOne(
        domain: string,
        transcriptionId: string,
        createSmartEnabled: boolean,
        textOnly: boolean,
    ): Promise<string | null> {
        try {
            const row =
                await this.transcriptionStore.findPipelineById(transcriptionId);
            if (row.domain?.toLowerCase() !== domain.toLowerCase()) {
                return RETRANSCRIBE_REASONS.foreignPortal;
            }
            if (isRowBusy(row)) return RETRANSCRIBE_REASONS.busy;
            const payload = retranscribePayloadOf(
                row,
                createSmartEnabled,
                textOnly,
            );
            if (!payload || !row.dedupKey) return RETRANSCRIBE_REASONS.noCall;
            await this.queueDispatcher.dispatch(
                QueueNames.CALL_REPORT,
                JobNames.CALL_REPORT_TRANSCRIBE,
                payload,
                row.dedupKey,
                transcribeJobOptions(this.configService),
            );
            return null;
        } catch (error) {
            if (error instanceof NotFoundException) {
                return RETRANSCRIBE_REASONS.notFound;
            }
            this.logger.warn(
                `Строка ${transcriptionId} (${domain}) не поставлена на повторное распознавание: ${(error as Error).message}`,
            );
            return RETRANSCRIBE_REASONS.notQueued;
        }
    }
}
