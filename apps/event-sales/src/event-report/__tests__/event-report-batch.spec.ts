import { AxiosInstance } from 'axios';
import { getCallContext } from '@lib/core/call-context';
import { BatchApiService } from '@/modules/bitrix/core/base/batch-api.service';
import { BitrixCore } from '@/modules/bitrix/core/base/bitrix-core.service';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import { EVENT_FLOW_READ_PAUSES_MS } from '../constants/event-flow.const';
import {
    EventReportBatch,
    readReportContextBatch,
} from '../lib/event-report-batch';
import {
    EVENT_REPORT_BITRIX_MESSAGE,
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
    describeEventFlowFailure,
} from '../lib/event-report-bitrix.error';
import { EventReportInitService } from '../services/init/event-report-init.service';

/**
 * Строгая пачка ядра отчёта на НАСТОЯЩЕЙ библиотеке: подменён только
 * HTTP-вызов чанка. Инстанс Битрикса общий на домен — поэтому важно не
 * только исключение, но и то, что команды упавшей пачки не «протекают» в
 * следующую (иначе повтор отчёта отправил бы их второй раз).
 */
class FakeBatchApi extends BatchApiService {
    /** Ключи команд каждого отправленного чанка — по порядку. */
    readonly sent: string[][] = [];
    /** Свои паузы повторов 5xx, с которыми ушёл каждый чанк. */
    readonly pauses: (readonly number[] | undefined)[] = [];

    constructor(private readonly responses: unknown[]) {
        super(
            {
                logger: { log: jest.fn(), warn: jest.fn() },
            } as unknown as BitrixCore,
            {} as unknown as AxiosInstance,
        );
    }

    protected executeBatch(
        batch: [string, string][],
    ): Promise<IBitrixBatchResponseResult> {
        const response = this.responses[this.sent.length];
        this.sent.push(batch.map(([key]) => key));
        this.pauses.push(getCallContext().transientPausesMs);
        return Promise.resolve(response as IBitrixBatchResponseResult);
    }

    protected sleep(): Promise<void> {
        return Promise.resolve();
    }
}

const okChunk = (key: string): IBitrixBatchResponseResult =>
    ({
        result: { [key]: true },
        result_error: [],
    }) as unknown as IBitrixBatchResponseResult;

/** Так библиотека видит HTTP 500 после исчерпанных повторов. */
const failedChunk = { message: 'Request failed with status code 500' };

const bitrixOf = (api: FakeBatchApi) =>
    ({ api }) as unknown as ConstructorParameters<typeof EventReportBatch>[0];

/** Основная пачка: прямая команда flow-сервиса + команда KPI в буфере. */
const queueReport = (api: FakeBatchApi, batch: EventReportBatch): void => {
    api.addCmdBatch('complete_task_828507', 'tasks.task.complete', {
        taskId: 828507,
    });
    batch.buffer.queue(() =>
        api.addCmdBatch('kpi_row', 'lists.element.add', { IBLOCK_ID: 1 }),
    );
};

describe('EventReportBatch — основная пачка записи отчёта', () => {
    it('чанк не выполнен — ошибка записи с текстом для менеджера', async () => {
        const api = new FakeBatchApi([failedChunk]);
        const batch = new EventReportBatch(bitrixOf(api));
        queueReport(api, batch);

        const error = await batch.send().then(
            () => null,
            (reason: unknown) => reason,
        );

        expect(error).toBeInstanceOf(EventReportBitrixError);
        expect(error).toMatchObject({
            stage: EVENT_REPORT_BITRIX_STAGE.write,
            userMessage: EVENT_REPORT_BITRIX_MESSAGE.write,
        });
        expect((error as Error).message).toContain('status code 500');
    });

    it('после сбоя буфер и очередь инстанса пусты — следующая пачка не повторяет упавшие команды', async () => {
        const api = new FakeBatchApi([failedChunk, okChunk('next_report')]);
        const failed = new EventReportBatch(bitrixOf(api));
        queueReport(api, failed);
        await expect(failed.send()).rejects.toBeInstanceOf(
            EventReportBitrixError,
        );

        expect(failed.buffer.getBufferSize()).toBe(0);
        expect(api.getCmdBatch()).toEqual({});
        // Повторный flush того же буфера ничего не отправляет.
        await failed.buffer.flush();
        expect(api.sent).toHaveLength(1);

        api.addCmdBatch('next_report', 'tasks.task.add', { fields: {} });
        await new EventReportBatch(bitrixOf(api)).send();
        expect(api.sent[1]).toEqual(['next_report']);
    });

    it('без strict та же пачка «прошла» бы молча — так операция и получала done', async () => {
        const api = new FakeBatchApi([failedChunk]);
        api.addCmdBatch('complete_task_828507', 'tasks.task.complete', {
            taskId: 828507,
        });

        await expect(api.callBatchWithConcurrency(1)).resolves.toEqual([]);
    });

    it('чанк выполнен — ответ как раньше: флаш буфера + хвостовой вызов', async () => {
        const api = new FakeBatchApi([okChunk('complete_task_828507')]);
        const batch = new EventReportBatch(bitrixOf(api));
        queueReport(api, batch);

        const results = await batch.send();

        expect(api.sent).toEqual([['complete_task_828507', 'kpi_row']]);
        expect(results).toEqual([okChunk('complete_task_828507')]);
    });

    /*
     * garantservisvoronezh, сделка 143623 (15 и 17.12.2026): ошибка базы в
     * одной команде — и Битрикс откатил задачу и строки KPI той же пачки,
     * хотя выдал им id. Отчёт при этом считался принятым.
     */
    it('ошибка базы в команде — отчёт не записан: Битрикс откатил всю пачку', async () => {
        const api = new FakeBatchApi([
            {
                result: { complete_task_828507: true, kpi_row: 290685 },
                result_error: {
                    update_base_deal_143623: {
                        error: 'ERROR_CORE',
                        error_description: 'SQL query error!',
                    },
                },
            },
        ]);
        const batch = new EventReportBatch(bitrixOf(api));
        queueReport(api, batch);

        const error = await batch.send().then(
            () => null,
            (reason: unknown) => reason,
        );

        expect(error).toBeInstanceOf(EventReportBitrixError);
        expect(error).toMatchObject({
            stage: EVENT_REPORT_BITRIX_STAGE.write,
            userMessage: EVENT_REPORT_BITRIX_MESSAGE.write,
        });
        expect((error as Error).message).toContain(
            'откатил записи пачки: команда update_base_deal_143623 — ERROR_CORE · SQL query error!',
        );
    });

    it('обычная ошибка команды пачку не откатывает — ответ как есть', async () => {
        const chunk = {
            result: { kpi_row: 290685 },
            result_error: {
                complete_task_828507: {
                    error: 'ERROR_CORE',
                    error_description: 'Задача уже завершена',
                },
            },
        } as unknown as IBitrixBatchResponseResult;
        const api = new FakeBatchApi([chunk]);
        const batch = new EventReportBatch(bitrixOf(api));
        queueReport(api, batch);

        await expect(batch.send()).resolves.toEqual([chunk]);
    });
});

describe('readReportContextBatch — чтение карточек перед записью', () => {
    it('чанк не выполнен — ошибка чтения: в Битрикс ничего не записано', async () => {
        const api = new FakeBatchApi([failedChunk]);
        api.addCmdBatch('get_company', 'crm.company.get', { id: 431 });

        await expect(
            readReportContextBatch(bitrixOf(api)),
        ).rejects.toMatchObject({
            stage: EVENT_REPORT_BITRIX_STAGE.read,
            userMessage: EVENT_REPORT_BITRIX_MESSAGE.read,
        });
        expect(api.getCmdBatch()).toEqual({});
    });

    it('чтение пережидает всплеск 500 дольше, запись повторов не добавляет', async () => {
        const api = new FakeBatchApi([okChunk('get_company'), okChunk('kpi')]);
        api.addCmdBatch('get_company', 'crm.company.get', { id: 431 });
        await readReportContextBatch(bitrixOf(api));

        const batch = new EventReportBatch(bitrixOf(api));
        queueReport(api, batch);
        await batch.send();

        expect(api.pauses[0]).toEqual(EVENT_FLOW_READ_PAUSES_MS);
        expect(api.pauses.slice(1)).not.toHaveLength(0);
        expect(api.pauses.slice(1).every(item => item === undefined)).toBe(
            true,
        );
    });

    it('чанк выполнен — ответ как есть', async () => {
        const api = new FakeBatchApi([okChunk('get_company')]);
        api.addCmdBatch('get_company', 'crm.company.get', { id: 431 });

        await expect(readReportContextBatch(bitrixOf(api))).resolves.toEqual([
            okChunk('get_company'),
        ]);
    });
});

describe('EventReportInitService.loadContext — чтение строгое', () => {
    it('Битрикс не ответил на чтение — отчёт падает до записи, а не идёт по пустому контексту', async () => {
        const api = new FakeBatchApi([failedChunk]);
        const bitrix = {
            api,
            batch: {
                company: {
                    get: (cmd: string, id: number) =>
                        api.addCmdBatch(cmd, 'crm.company.get', { id }),
                },
                deal: {
                    getList: (cmd: string) =>
                        api.addCmdBatch(cmd, 'crm.deal.list', {}),
                },
            },
        };
        const portal = { getEntityFieldByCode: () => undefined };

        await expect(
            new EventReportInitService().loadContext(
                {
                    domain: 'garant.bitrix24.ru',
                    context: { companyId: 431 },
                } as never,
                bitrix as never,
                portal as never,
            ),
        ).rejects.toMatchObject({ stage: EVENT_REPORT_BITRIX_STAGE.read });
    });
});

describe('describeEventFlowFailure — что видит менеджер', () => {
    it('сбой Битрикса: на экран — человеческий текст, в журнал — причина', () => {
        const failure = describeEventFlowFailure(
            new EventReportBitrixError(
                EVENT_REPORT_BITRIX_STAGE.write,
                new Error('Request failed with status code 500'),
            ),
        );

        expect(failure.screen).toBe(EVENT_REPORT_BITRIX_MESSAGE.write);
        expect(failure.screen).not.toMatch(/\d{3}|batch|Батч/i);
        expect(failure.journal).toContain('status code 500');
        // Этап — для журнала отчёта: «часть могла сохраниться».
        expect(failure.stage).toBe(EVENT_REPORT_BITRIX_STAGE.write);
    });

    it('прочие ошибки потока — текст как раньше, этапа ядра нет', () => {
        expect(describeEventFlowFailure(new Error('нет сущности'))).toEqual({
            screen: 'нет сущности',
            journal: 'нет сущности',
            stage: null,
        });
        expect(describeEventFlowFailure('строка')).toEqual({
            screen: 'строка',
            journal: 'строка',
            stage: null,
        });
    });
});
