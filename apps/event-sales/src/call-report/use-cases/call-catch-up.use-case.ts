import { Injectable, Logger } from '@nestjs/common';
import {
    CallOperationStore,
    doneCallOperation,
    failedCallOperation,
    queuedCallOperation,
    runningCallOperation,
    type CallCatchUpJobData,
    type CallCatchUpResult,
    type CallCatchUpState,
} from '@lib/call-lib/call-report/call-catch-up';
import { CallReportSettingsService } from '../services/call-report-settings.service';
import {
    CATCH_UP_PORTAL_DISABLED_MESSAGE,
    catchUpResultOf,
    catchUpScanOptions,
} from './call-catch-up.util';
import { CallReportScanUseCase } from './call-report-scan.use-case';

/** Отказ, текст которого годится для админки как есть. */
class CallCatchUpRefusal extends Error {}

const FAILURE_MESSAGE =
    'Догон не выполнен: портал не ответил или сервер не справился. Подробности — в журнале сервера; повторите запуск позже.';

/**
 * Догон звонков за период из админки (воркер event-sales). Зовёт тот же скан,
 * что обход по расписанию, — с настройками ПОРТАЛА и окном по датам:
 * - подсчёт (`count`) — те же правила отбора без брони и постановки в
 *   очередь, итог — счётчики и раскладка «возьмётся» по длительности;
 * - запуск (`run`) — ставит в очередь не больше `maxCalls` звонков, старые
 *   первыми; повторный запуск продолжает с того, что ещё не взято (занятые
 *   отсекает ключ дедупликации).
 *
 * Ход и итог — в Redis (CallOperationStore), замок портала снимается в любом
 * случае. Отказ наружу не бросается: причина пишется в состояние словами.
 * `@Injectable` без bitrix-состояния — Битрикс берёт сам скан.
 */
@Injectable()
export class CallCatchUpUseCase {
    private readonly logger = new Logger(CallCatchUpUseCase.name);

    constructor(
        private readonly store: CallOperationStore,
        private readonly scan: CallReportScanUseCase,
        private readonly settingsService: CallReportSettingsService,
    ) {}

    async execute(data: CallCatchUpJobData): Promise<CallCatchUpState> {
        const base =
            (await this.store.read<CallCatchUpResult>(data.operationId)) ??
            queuedCallOperation<CallCatchUpResult>(
                {
                    operationId: data.operationId,
                    kind: 'catch_up',
                    domain: data.domain,
                },
                new Date(),
            );
        await this.store.write(runningCallOperation(base, new Date()));
        try {
            const result = await this.compute(data);
            return await this.store.write(
                doneCallOperation(base, result, new Date()),
            );
        } catch (error) {
            const refused = error instanceof CallCatchUpRefusal;
            this.logger.warn(
                `Догон звонков ${data.domain} (${data.dateFrom}..${data.dateTo}, ${data.mode}) не выполнен: ${(error as Error).message}`,
            );
            return await this.store.write(
                failedCallOperation(
                    base,
                    refused ? (error as Error).message : FAILURE_MESSAGE,
                    new Date(),
                ),
            );
        } finally {
            await this.store
                .releaseCatchUpLock(data.domain, data.operationId)
                .catch((error: Error) =>
                    this.logger.warn(
                        `Замок догона ${data.domain} не снят: ${error.message} — истечёт сам`,
                    ),
                );
        }
    }

    private async compute(
        data: CallCatchUpJobData,
    ): Promise<CallCatchUpResult> {
        const portal = await this.settingsService.resolve(data.domain);
        if (!portal.enabled) {
            throw new CallCatchUpRefusal(CATCH_UP_PORTAL_DISABLED_MESSAGE);
        }
        const scan = await this.scan.execute(
            data.domain,
            catchUpScanOptions(data, portal),
        );
        return catchUpResultOf(data, scan);
    }
}
