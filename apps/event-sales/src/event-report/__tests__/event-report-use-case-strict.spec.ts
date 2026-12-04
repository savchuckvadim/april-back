import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import {
    EVENT_REPORT_BITRIX_MESSAGE,
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../lib/event-report-bitrix.error';
import {
    buildEventReportUseCase,
    useCaseDto,
} from './event-report-use-case.fixture';

/**
 * Основная пачка отчёта — СТРОГАЯ.
 *
 * garantservisvoronezh 04.12.2026, задача 828507: портал дважды ответил 500
 * на основную пачку (закрытие задачи, новая основная сделка, новая задача).
 * Без strict библиотека написала «Skipping failed batch» и вернула пустой
 * ответ, use-case дошёл до конца, операция получила `done`, и повторную
 * отправку отклонила защита от дублей. Теперь такой отчёт падает, и его
 * можно отправить заново; хвостовые волны после состоявшейся основной
 * записи по-прежнему отчёт не роняют.
 */

/** Хвост, дошедший до исполнения, — по порядку вызова. */
const mockTail: string[] = [];
/** Кладёт ли KPI команды в буфер (портал без KPI-списка — не кладёт). */
const mockKpiQueuesIntoBuffer = { value: true };

interface MockBatchApi {
    api: { callBatchWithConcurrency(limit: number): Promise<unknown[]> };
}

jest.mock('../services/entity/event-report-entity-flow.service', () => ({
    EventReportEntityFlowService: class {
        queue(): void {}
    },
}));
jest.mock('../services/deal/event-report-deal-flow.service', () => ({
    EventReportDealFlowService: class {
        queue(): { baseDealId: null } {
            return { baseDealId: null };
        }
    },
}));
jest.mock('../services/task/event-report-task-flow.service', () => ({
    ...jest.requireActual<Record<string, unknown>>(
        '../services/task/event-report-task-flow.service',
    ),
    EventReportTaskFlowService: class {
        readClosingChecklist(): Promise<void> {
            return Promise.resolve();
        }
        readMissingLeads(): Promise<void> {
            return Promise.resolve();
        }
        queueClose(): void {}
        queue(): void {}
        notifyTransfer(): Promise<void> {
            mockTail.push('transfer-notify');
            return Promise.resolve();
        }
    },
}));
jest.mock('../services/kpi-list/event-report-kpi-flow.service', () => ({
    EventReportKpiFlowService: class {
        queue(
            _ctx: unknown,
            _deals: unknown,
            buffer: { queue(fn: () => void): void },
        ): Promise<unknown[]> {
            if (mockKpiQueuesIntoBuffer.value) buffer.queue(() => {});
            return Promise.resolve([]);
        }
        flushDeferredUnique(): Promise<void> {
            mockTail.push('kpi-second-wave');
            return Promise.resolve();
        }
    },
}));
jest.mock('../services/post-fail/event-report-post-fail.service', () => ({
    EventReportPostFailService: class {
        queue(): void {}
    },
}));
jest.mock('../services/lead/event-report-lead-relation.service', () => ({
    EventReportLeadRelationService: class {
        queue(): void {}
    },
}));
jest.mock('../services/lead/event-report-lead-request-sync.service', () => ({
    // Как настоящий синк: своя волна после основной пачки, НЕСТРОГАЯ
    // (сам синк — event-report-lead-request-sync.spec).
    EventReportLeadRequestSyncService: class {
        constructor(private readonly bitrix: MockBatchApi) {}
        async run(): Promise<void> {
            mockTail.push('lead-request-sync');
            await this.bitrix.api.callBatchWithConcurrency(1);
        }
    },
}));
jest.mock(
    '../services/return-to-tmc/event-report-return-to-tmc.service',
    () => ({
        EventReportReturnToTmcService: class {
            apply(): Promise<void> {
                mockTail.push('return-to-tmc');
                return Promise.resolve();
            }
        },
    }),
);
jest.mock('../services/timeline/event-report-timeline.service', () => ({
    EventReportTimelineService: class {
        queue(): void {}
    },
}));

/** Причина, с которой библиотека бросает на упавшем строгом чанке. */
const CHUNK_FAILED =
    'Батч-чанк не выполнен (offset 0, 3 команд): Request failed with ' +
    'status code 500. Результат был бы неполным, выполнение остановлено.';

const okChunk = {
    result: { complete_task_828507: true },
    result_error: [],
} as unknown as IBitrixBatchResponseResult;

/**
 * Битрикс по семантике библиотеки (BatchApiService.callBatchWithConcurrency):
 * с вызова `downFrom` (1-based) чанки не выполняются — strict бросает,
 * без strict «Skipping failed batch» и пустой ответ. `strict` — флаги
 * вызовов по порядку.
 */
const makeBitrix = (downFrom: number | null) => {
    const strict: boolean[] = [];
    const callBatchWithConcurrency = (
        _limit: number,
        options?: { strict?: boolean },
    ): Promise<IBitrixBatchResponseResult[]> => {
        strict.push(options?.strict === true);
        if (downFrom === null || strict.length < downFrom) {
            return Promise.resolve(strict.length === 1 ? [okChunk] : []);
        }
        return options?.strict
            ? Promise.reject(new Error(CHUNK_FAILED))
            : Promise.resolve([]);
    };
    return { bitrix: { api: { callBatchWithConcurrency } }, strict };
};

const run = (downFrom: number | null) => {
    const { bitrix, strict } = makeBitrix(downFrom);
    const dispatch = jest.fn<Promise<void>, [Record<string, unknown>]>(() =>
        Promise.resolve(),
    );
    const useCase = buildEventReportUseCase({ bitrix, dispatch });
    return { execute: () => useCase.execute(useCaseDto), strict, dispatch };
};

describe('EventReportUseCase — основная пачка строгая', () => {
    beforeEach(() => {
        mockTail.length = 0;
        mockKpiQueuesIntoBuffer.value = true;
    });

    it('Битрикс не принял основную пачку — исключение вместо молчаливого успеха, хвост не выполняется', async () => {
        const { execute, strict, dispatch } = run(1);

        const error = await execute().then(
            () => null,
            (reason: unknown) => reason,
        );

        expect(error).toBeInstanceOf(EventReportBitrixError);
        const failure = error as EventReportBitrixError;
        expect(failure.stage).toBe(EVENT_REPORT_BITRIX_STAGE.write);
        expect(failure.userMessage).toBe(EVENT_REPORT_BITRIX_MESSAGE.write);
        // Техническая причина — в тексте ошибки для журнала.
        expect(failure.message).toContain('status code 500');
        // Упала отправка буфера; хвостовой вызов уже не делался.
        expect(strict).toEqual([true]);
        expect(mockTail).toEqual([]);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('буфер пуст — пачку уносит хвостовой вызов, и он тоже строгий', async () => {
        mockKpiQueuesIntoBuffer.value = false;
        const { execute, strict, dispatch } = run(1);

        await expect(execute()).rejects.toBeInstanceOf(EventReportBitrixError);

        expect(strict).toEqual([true]);
        expect(mockTail).toEqual([]);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('пачка прошла — как раньше: успех, хвост и сайд-очереди', async () => {
        const { execute, strict, dispatch } = run(null);

        const result = await execute();

        expect(result.success).toBe(true);
        expect(result.commandsCount).toBe(1);
        // Отправка буфера и хвостовой вызов — строгие, волна синка — нет.
        expect(strict).toEqual([true, true, false]);
        expect(mockTail).toEqual(
            expect.arrayContaining([
                'kpi-second-wave',
                'lead-request-sync',
                'transfer-notify',
            ]),
        );
        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('Битрикс лёг после основной пачки — хвостовые волны отчёт не роняют', async () => {
        const { execute, strict, dispatch } = run(3);

        const result = await execute();

        expect(result.success).toBe(true);
        expect(strict).toEqual([true, true, false]);
        expect(mockTail).toContain('lead-request-sync');
        expect(dispatch).toHaveBeenCalledTimes(1);
    });
});
