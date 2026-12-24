import 'reflect-metadata';
import { Process, Processor } from '@nestjs/bull';
import { BULL_MODULE_QUEUE_PROCESS } from '@nestjs/bull/dist/bull.constants';
import { CallContext, getCallContext } from '@lib/core/call-context';
import type { KpiWork } from '../constants/kpi-work.const';
import {
    jobDomainOf,
    KPI_CALL_SOURCE_METADATA,
    KpiCallSource,
} from '../lib/kpi-call-source.decorator';

/**
 * Подпись фоновой работы kpi-report-sales (задача 9, пункт 3): источник и
 * описание в контексте вызова, портал задачи очереди — из job.data.domain;
 * класс — фон, как без подписи; метаданные Bull на месте.
 */

const WORK: KpiWork = {
    source: 'queue:kpi-test',
    operation: 'Очередь: проверка подписи',
};

@Processor('test-queue')
class TestProcessor {
    seen: CallContext[] = [];

    @Process('test-job')
    @KpiCallSource(WORK)
    handle(job: { data: { domain?: string } }): Promise<string> {
        this.seen.push({ ...getCallContext() });
        return Promise.resolve(job.data.domain ?? '');
    }

    @KpiCallSource(WORK)
    tick(): Promise<void> {
        this.seen.push({ ...getCallContext() });
        return Promise.resolve();
    }
}

describe('KpiCallSource — подпись крона и обработчика очереди', () => {
    it('задача очереди: фоновый контекст с источником, описанием и порталом', async () => {
        const processor = new TestProcessor();

        await expect(
            processor.handle({
                data: { domain: 'garantservisvoronezh.bitrix24.ru' },
            }),
        ).resolves.toBe('garantservisvoronezh.bitrix24.ru');

        expect(processor.seen[0]).toEqual({
            callClass: 'background',
            source: 'queue:kpi-test',
            operation: 'Очередь: проверка подписи',
            domain: 'garantservisvoronezh.bitrix24.ru',
        });
    });

    it('крон (без аргументов): источник и описание, портала нет', async () => {
        const processor = new TestProcessor();

        await processor.tick();

        expect(processor.seen[0]).toEqual({
            callClass: 'background',
            source: 'queue:kpi-test',
            operation: 'Очередь: проверка подписи',
        });
    });

    it('параллельные задачи не видят портал друг друга', async () => {
        const processor = new TestProcessor();

        await Promise.all([
            processor.handle({ data: { domain: 'a.bitrix24.ru' } }),
            processor.handle({ data: { domain: 'b.bitrix24.ru' } }),
        ]);

        expect(processor.seen.map(context => context.domain).sort()).toEqual([
            'a.bitrix24.ru',
            'b.bitrix24.ru',
        ]);
    });

    it('вне подписи — прежний контекст по умолчанию (подпись не протекает)', async () => {
        const processor = new TestProcessor();
        await processor.handle({ data: { domain: 'a.bitrix24.ru' } });

        expect(getCallContext()).toEqual({
            callClass: 'background',
            source: 'unmarked',
        });
    });

    it('метаданные Bull и число параметров сохранены, метка подписи есть', () => {
        // Сама функция метода (не вызов) — через дескриптор прототипа.
        const handle = Object.getOwnPropertyDescriptor(
            TestProcessor.prototype,
            'handle',
        )?.value as (...args: unknown[]) => unknown;

        expect(Reflect.getMetadata(BULL_MODULE_QUEUE_PROCESS, handle)).toEqual({
            name: 'test-job',
        });
        expect(handle).toHaveLength(1);
        expect(handle.name).toBe('handle');
        expect(Reflect.getMetadata(KPI_CALL_SOURCE_METADATA, handle)).toBe(
            WORK,
        );
    });
});

describe('jobDomainOf — портал задачи очереди', () => {
    it.each<[string, unknown, string | undefined]>([
        [
            'задача с порталом',
            { data: { domain: ' a.bitrix24.ru ' } },
            'a.bitrix24.ru',
        ],
        [
            'задача без портала (только токен)',
            { data: { token: 't' } },
            undefined,
        ],
        ['пустой портал', { data: { domain: '  ' } }, undefined],
        ['портал не строкой', { data: { domain: 42 } }, undefined],
        ['нет data', {}, undefined],
        ['крон без аргумента', undefined, undefined],
        ['null', null, undefined],
    ])('%s', (_name, arg, expected) => {
        expect(jobDomainOf(arg)).toBe(expected);
    });
});
