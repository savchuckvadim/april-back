import { ConflictException } from '@nestjs/common';
import { Job } from 'bull';
import { AppCacheService } from '@lib/app-cache';
import { RedisService } from '@lib/core/redis/redis.service';
import { WsService } from '@/core/ws';
import { QueueConcurrencyService } from '@/modules/queue/concurrency/queue-concurrency.service';
import { QueueDispatcherService } from '@/modules/queue/dispatch/queue-dispatcher.service';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';
import { EventFlowJobData } from '../dto/event-flow-job.dto';
import { EnumEventFlowStatus } from '../dto/response/event-flow-operation.dto';
import { EVENT_FLOW_SUBJECT_CLAIM_TTL_SECONDS } from '../constants/event-flow.const';
import {
    EnumEventItemResultType,
    EnumWorkStatusCode,
} from '../types/report-types';
import {
    EVENT_REPORT_BITRIX_MESSAGE,
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../lib/event-report-bitrix.error';
import { EventSalesController } from '../controllers/event-sales.controller';
import { EventFlowProcessor } from '../queue/event-flow.processor';
import { EventFlowDuplicateGuardService } from '../services/flow-guard/event-flow-duplicate-guard.service';
import { EventFlowStatusService } from '../services/status/event-flow-status.service';
import { EventReportUseCase } from '../use-cases/event-report.use-case';
import { EventReportTmcUseCase } from '../../event-report-tmc/use-cases/event-report-tmc.use-case';
import { FakeRedisClient } from './fake-redis.fixture';

/**
 * Повторная отправка после сбоя Битрикса — сквозь приём отчёта
 * (контроллер), воркер, настоящие статус операции и замок «по этому делу
 * отчёт уже принят» (Redis и кэш — в памяти).
 *
 * garantservisvoronezh 04.12.2026: отчёт по задаче 828507 не записался, но
 * получил `done`, и через пять минут повтор отклонили «уже есть операция …
 * (done)». Упавший отчёт обязан освобождать дело сразу — и для нового
 * отчёта, и для кнопки «Повторить», которая шлёт ТОТ ЖЕ operationId.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const KEY = `event-sales-flow:subject:${DOMAIN}:task:828507`;

const dto = {
    domain: DOMAIN,
    currentTask: { id: 828507 },
    report: {
        resultStatus: EnumEventItemResultType.RESULT,
        workStatus: { current: { code: EnumWorkStatusCode.inJob } },
        isNoCall: false,
    },
    plan: { isActive: true },
    context: { companyId: 77771 },
} as unknown as EventSalesFlowDto;

const bitrixFailure = () =>
    new EventReportBitrixError(
        EVENT_REPORT_BITRIX_STAGE.write,
        new Error('Request failed with status code 500'),
    );

/** AppCache в памяти: статус операции живёт по ключу. */
const makeStatuses = () => {
    const store = new Map<string, unknown>();
    const appCache = {
        get: (ref: { key: string }) =>
            Promise.resolve(store.get(ref.key) ?? null),
        set: (opts: { key: string; data: unknown }) => {
            store.set(opts.key, opts.data);
            return Promise.resolve({});
        },
    };
    return new EventFlowStatusService(appCache as unknown as AppCacheService);
};

type DispatchArgs = [string, string, EventFlowJobData, string, object];

const setup = (execute: jest.Mock) => {
    const client = new FakeRedisClient();
    const statuses = makeStatuses();
    const guard = new EventFlowDuplicateGuardService(
        { getClient: () => client } as unknown as RedisService,
        statuses,
    );
    const dispatch = jest.fn<Promise<object>, DispatchArgs>(() =>
        Promise.resolve({}),
    );
    const controller = new EventSalesController(
        { dispatch } as unknown as QueueDispatcherService,
        statuses,
        {} as unknown as ConstructorParameters<typeof EventSalesController>[2],
        {
            assertValid: () => Promise.resolve(),
        } as unknown as ConstructorParameters<typeof EventSalesController>[3],
        guard,
        {} as unknown as ConstructorParameters<typeof EventSalesController>[5],
    );
    const processor = new EventFlowProcessor(
        { sendToClient: jest.fn() } as unknown as WsService,
        statuses,
        { execute } as unknown as EventReportUseCase,
        { execute: jest.fn() } as unknown as EventReportTmcUseCase,
        {
            acquire: () =>
                Promise.resolve({
                    acquired: true,
                    release: () => Promise.resolve(),
                }),
        } as unknown as QueueConcurrencyService,
        guard,
    );
    /** Отправка отчёта менеджером — как её принимает ручка. */
    const post = (operationId: string) =>
        controller.getFlow({ ...dto, operationId } as EventSalesFlowDto);
    /** Воркер выполняет последний поставленный джоб. */
    const runLastJob = () => {
        const [, , data, jobId] =
            dispatch.mock.calls[dispatch.mock.calls.length - 1];
        return processor.handle({
            id: jobId,
            timestamp: Date.now(),
            data,
            queue: { add: jest.fn() },
        } as unknown as Job<EventFlowJobData>);
    };
    return { client, statuses, dispatch, post, runLastJob };
};

describe('Отчёт упал на записи — новый отчёт по тому же делу проходит', () => {
    it('Битрикс не принял пачку: failed с текстом для менеджера, дело свободно, новый отчёт принят', async () => {
        const execute = jest.fn().mockRejectedValue(bitrixFailure());
        const { client, statuses, post, runLastJob } = setup(execute);
        await post('op-1');

        await expect(runLastJob()).rejects.toBeInstanceOf(
            EventReportBitrixError,
        );

        const operation = await statuses.get(DOMAIN, 'op-1');
        expect(operation?.status).toBe(EnumEventFlowStatus.FAILED);
        expect(operation?.error).toBe(EVENT_REPORT_BITRIX_MESSAGE.write);
        expect(client.values.has(KEY)).toBe(false);

        await expect(post('op-2')).resolves.toMatchObject({
            status: EnumEventFlowStatus.QUEUED,
        });
        expect(client.values.get(KEY)).toBe('op-2');
    });

    it('для сравнения: отчёт выполнен — новый в те же минуты отклоняется', async () => {
        const execute = jest.fn().mockResolvedValue({ success: true });
        const { post, runLastJob } = setup(execute);
        await post('op-1');

        await runLastJob();

        await expect(post('op-2')).rejects.toBeInstanceOf(ConflictException);
    });
});

describe('«Повторить» — тот же operationId', () => {
    it('упавшая операция ставится заново: queued без старой ошибки, своё дело, воркер её выполняет', async () => {
        const execute = jest
            .fn()
            .mockRejectedValueOnce(bitrixFailure())
            .mockResolvedValueOnce({ success: true });
        const { client, statuses, dispatch, post, runLastJob } = setup(execute);
        await post('op-1');
        await runLastJob().catch(() => undefined);
        const failed = await statuses.get(DOMAIN, 'op-1');

        const retried = await post('op-1');

        expect(retried).toMatchObject({
            operationId: 'op-1',
            status: EnumEventFlowStatus.QUEUED,
            error: null,
        });
        expect(client.values.get(KEY)).toBe('op-1');
        expect(dispatch).toHaveBeenCalledTimes(2);
        // Свой id джоба: прежний Bull мог ещё не убрать — `add` с тем же
        // id молча не добавил бы ничего.
        const [, , data, jobId] = dispatch.mock.calls[1];
        expect(jobId).toBe(
            `op-1:retry:${Date.parse(failed?.finishedAt ?? '')}`,
        );
        expect(data.operationId).toBe('op-1');

        await runLastJob();

        expect(execute).toHaveBeenCalledTimes(2);
        expect((await statuses.get(DOMAIN, 'op-1'))?.status).toBe(
            EnumEventFlowStatus.DONE,
        );
    });

    it('выполненная операция возвращается как была — повторно не ставится', async () => {
        const execute = jest.fn().mockResolvedValue({ success: true });
        const { dispatch, post, runLastJob } = setup(execute);
        await post('op-1');
        await runLastJob();

        await expect(post('op-1')).resolves.toMatchObject({
            operationId: 'op-1',
            status: EnumEventFlowStatus.DONE,
        });
        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('дело уже занял другой отчёт — 409 тем же текстом, что у защиты от дублей', async () => {
        const execute = jest.fn().mockRejectedValue(bitrixFailure());
        const { statuses, dispatch, post, runLastJob } = setup(execute);
        await post('op-1');
        await runLastJob().catch(() => undefined);
        // Пока менеджер думал, по делу ушёл другой отчёт.
        await post('op-2');

        await expect(post('op-1')).rejects.toThrow(
            new ConflictException(
                'Отчёт по этому делу уже отправляется — дождитесь, список ' +
                    'обновится сам. Второй не записан',
            ),
        );
        expect((await statuses.get(DOMAIN, 'op-1'))?.status).toBe(
            EnumEventFlowStatus.FAILED,
        );
        expect(dispatch).toHaveBeenCalledTimes(2);
    });

    /*
     * Окно гонки: фронт увидел `failed`, а воркер первого прогона ещё не
     * закончил свой `catch`. Снимай он замок после статуса — удалил бы
     * свежий замок повтора (у них один operationId), и повтор шёл бы без
     * защиты дела.
     */
    it('«Повторить» сразу после failed занимает дело, и воркер первого прогона замок не снимает', async () => {
        const execute = jest.fn().mockRejectedValue(bitrixFailure());
        const { client, statuses, post, runLastJob } = setup(execute);
        await post('op-1');
        let retried: Awaited<ReturnType<typeof post>> | null = null;
        jest.spyOn(statuses, 'setFailed').mockImplementationOnce(
            async (...args) => {
                // Вложенный вызов шпиона уже без подмены — настоящая запись.
                const failed = await statuses.setFailed(...args);
                retried = await post('op-1');
                return failed;
            },
        );

        await expect(runLastJob()).rejects.toBeInstanceOf(
            EventReportBitrixError,
        );

        expect(retried).toMatchObject({ status: EnumEventFlowStatus.QUEUED });
        expect(client.values.get(KEY)).toBe('op-1');
        expect(client.ttl.get(KEY)).toBe(EVENT_FLOW_SUBJECT_CLAIM_TTL_SECONDS);
    });
});
