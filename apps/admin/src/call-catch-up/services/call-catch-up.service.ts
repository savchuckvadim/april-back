import { randomUUID } from 'crypto';
import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    CallOperationStore,
    queuedCallOperation,
    validateCatchUpPeriod,
    type CallCatchUpJobData,
    type CallCatchUpMode,
    type CallCatchUpResult,
    type CallCatchUpState,
} from '@lib/call-lib/call-report/call-catch-up';

/**
 * Догон разовый: без повторов, следов в очереди не оставляет. Срок с запасом
 * на подсчёт месяца портала (на каждый звонок — запрос к Битриксу).
 */
const CATCH_UP_JOB_OPTIONS = {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
    timeout: 60 * 60 * 1000,
} as const;

export interface CallCatchUpStartInput {
    domain: string;
    dateFrom: string;
    dateTo: string;
    mode: CallCatchUpMode;
    maxCalls?: number;
    createSmartItem?: boolean;
    requestedBy?: string;
}

/**
 * Догон звонков портала за период — сторона админки: проверяет период,
 * берёт замок портала (одна операция на портал), ставит задание воркеру
 * event-sales (у админки нет ни телефонии, ни конвейера разбора) и отдаёт
 * состояние на опросе. Сам ничего не считает и не пишет в Битрикс.
 */
@Injectable()
export class CallCatchUpService {
    constructor(
        private readonly store: CallOperationStore,
        private readonly queueDispatcher: QueueDispatcherService,
    ) {}

    async start(
        input: CallCatchUpStartInput,
        now: Date = new Date(),
    ): Promise<CallCatchUpState> {
        const domain = input.domain.trim();
        const problem =
            validateCatchUpPeriod(input, now) ??
            (input.mode === 'run' && input.maxCalls === undefined
                ? 'Для запуска укажите, сколько звонков поставить: maxCalls от 1 до 500.'
                : null);
        if (problem) throw new BadRequestException(problem);

        const operationId = randomUUID();
        const lock = await this.store.acquireCatchUpLock(domain, operationId);
        if (!lock.acquired) {
            throw new ConflictException(
                `На портале ${domain} уже идёт догон звонков (операция ${lock.holder ?? 'неизвестна'}). Дождитесь его окончания и запустите снова.`,
            );
        }
        try {
            const state = await this.store.write(
                queuedCallOperation<CallCatchUpResult>(
                    { operationId, kind: 'catch_up', domain },
                    now,
                ),
            );
            await this.queueDispatcher.dispatch(
                QueueNames.CALL_REPORT,
                JobNames.CALL_REPORT_CATCH_UP,
                this.jobData(operationId, domain, input),
                operationId,
                CATCH_UP_JOB_OPTIONS,
            );
            return state;
        } catch (error) {
            await this.store
                .releaseCatchUpLock(domain, operationId)
                .catch(() => undefined);
            throw error;
        }
    }

    async status(operationId: string): Promise<CallCatchUpState> {
        const state = await this.store.read<CallCatchUpResult>(operationId);
        if (!state || state.kind !== 'catch_up') {
            throw new NotFoundException(
                'Операция не найдена: состояние хранится сутки. Запустите догон заново.',
            );
        }
        return state;
    }

    /** Задание воркеру: поля запуска (лимит, карточки) — только у режима запуска. */
    private jobData(
        operationId: string,
        domain: string,
        input: CallCatchUpStartInput,
    ): CallCatchUpJobData {
        return {
            operationId,
            domain,
            mode: input.mode,
            dateFrom: input.dateFrom,
            dateTo: input.dateTo,
            ...(input.mode === 'run'
                ? {
                      maxCalls: input.maxCalls,
                      createSmartItem: input.createSmartItem ?? false,
                  }
                : {}),
            ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}),
        };
    }
}
