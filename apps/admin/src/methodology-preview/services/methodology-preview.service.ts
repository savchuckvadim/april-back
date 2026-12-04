import { randomUUID } from 'crypto';
import {
    BadRequestException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    MethodologyPreviewStore,
    parseMethodology,
    queuedMethodologyPreview,
    type MethodologyPreviewJobData,
    type MethodologyPreviewState,
} from '@lib/call-lib/call-report/methodology';

/**
 * Срок задания проверки черновика, мс. С голосованием (passVotes: 3) проход
 * методики — втрое больше запросов при том же пределе трёх одновременных:
 * 6 групп × 3 и спирали — 7 волн по 30–60 с, то есть 3,5–7 минут, плюс
 * повторы, таймаут зависшего запроса (до 180 с) и проверка цитат. Прежних
 * 10 минут на это не хватало впритык (04.12.2026).
 */
export const METHODOLOGY_PREVIEW_JOB_TIMEOUT_MS = 25 * 60 * 1000;

/** Проверка разовая: без повторов, следов в очереди не оставляет. */
const PREVIEW_JOB_OPTIONS = {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
    timeout: METHODOLOGY_PREVIEW_JOB_TIMEOUT_MS,
} as const;

export interface MethodologyPreviewStartInput {
    domain: string;
    transcriptionId: string;
    config: unknown;
    requestedBy?: string;
}

/**
 * Проверка черновика методики на одном звонке — сторона админки: проверяет
 * конфиг, ставит задание воркеру event-sales (у админки нет расшифровок и
 * конвейера разбора) и отдаёт состояние на опросе. Ничего не сохраняет в
 * таблицу методик.
 */
@Injectable()
export class MethodologyPreviewService {
    constructor(
        private readonly store: MethodologyPreviewStore,
        private readonly queueDispatcher: QueueDispatcherService,
    ) {}

    /** Ставит проверку; конфиг с ошибками до очереди не доходит. */
    async start(
        input: MethodologyPreviewStartInput,
    ): Promise<MethodologyPreviewState> {
        const parsed = parseMethodology(input.config);
        if (!parsed.ok) {
            throw new BadRequestException(
                `Черновик не проходит проверку: ${parsed.errors.join('; ')}`,
            );
        }
        const data: MethodologyPreviewJobData = {
            previewId: randomUUID(),
            domain: input.domain,
            transcriptionId: input.transcriptionId,
            config: input.config,
            ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}),
        };
        // Состояние пишется до постановки: опрос сразу видит «в очереди».
        const state = await this.store.write(
            queuedMethodologyPreview(data, new Date()),
        );
        await this.queueDispatcher.dispatch(
            QueueNames.CALL_REPORT,
            JobNames.CALL_REPORT_METHODOLOGY_PREVIEW,
            data,
            data.previewId,
            PREVIEW_JOB_OPTIONS,
        );
        return state;
    }

    async status(previewId: string): Promise<MethodologyPreviewState> {
        const state = await this.store.read(previewId);
        if (!state) {
            throw new NotFoundException(
                'Проверка не найдена: результат хранится час. Запустите проверку заново.',
            );
        }
        return state;
    }
}
