import { randomUUID } from 'crypto';
import {
    BadRequestException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { TranscriptionStoreService } from '@lib/call-lib';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    CallOperationStore,
    queuedCallOperation,
    type CallRetranscribeJobData,
    type CallRetranscribeResult,
    type CallRetranscribeState,
} from '@lib/call-lib/call-report/call-catch-up';

/** Разовое задание: без повторов, следов в очереди не оставляет. */
const RETRANSCRIBE_JOB_OPTIONS = {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
    timeout: 15 * 60 * 1000,
} as const;

export interface CallRetranscribeStartInput {
    domain: string;
    transcriptionIds: string[];
    requestedBy?: string;
    /** Только расшифровка, без нового разбора и карточки. */
    textOnly?: boolean;
}

/**
 * Повторное распознавание звонков — сторона админки: убеждается, что все
 * строки принадлежат порталу запроса (чужие и несуществующие — отказ всему
 * запросу), ставит задание воркеру event-sales и отдаёт состояние на опросе.
 * Распознавание и разбор идут в воркере, админка ничего не пересчитывает.
 */
@Injectable()
export class CallRetranscribeService {
    constructor(
        private readonly store: CallOperationStore,
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly queueDispatcher: QueueDispatcherService,
    ) {}

    async start(
        input: CallRetranscribeStartInput,
        now: Date = new Date(),
    ): Promise<CallRetranscribeState> {
        const domain = input.domain.trim();
        await this.assertOwnRows(domain, input.transcriptionIds);

        const operationId = randomUUID();
        const state = await this.store.write(
            queuedCallOperation<CallRetranscribeResult>(
                { operationId, kind: 'retranscribe', domain },
                now,
            ),
        );
        const data: CallRetranscribeJobData = {
            operationId,
            domain,
            transcriptionIds: input.transcriptionIds,
            ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}),
            ...(input.textOnly === true ? { textOnly: true } : {}),
        };
        await this.queueDispatcher.dispatch(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_RETRANSCRIBE,
            data,
            operationId,
            RETRANSCRIBE_JOB_OPTIONS,
        );
        return state;
    }

    async status(operationId: string): Promise<CallRetranscribeState> {
        const state =
            await this.store.read<CallRetranscribeResult>(operationId);
        if (!state || state.kind !== 'retranscribe') {
            throw new NotFoundException(
                'Операция не найдена: состояние хранится сутки. Запустите повторное распознавание заново.',
            );
        }
        return state;
    }

    /** Все номера — расшифровки этого портала; иначе отказ с перечнем чужих. */
    private async assertOwnRows(
        domain: string,
        ids: readonly string[],
    ): Promise<void> {
        const own = new Set(
            (await this.transcriptionStore.findLiteByIds(domain, ids)).map(
                row => row.id,
            ),
        );
        const foreign = ids.filter(id => !own.has(id));
        if (foreign.length) {
            throw new BadRequestException(
                `Расшифровки ${foreign.join(', ')} не найдены на портале ${domain}: проверьте номера и портал. Запрос не выполнен.`,
            );
        }
    }
}
