import { INestApplication, LoggerService } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { SchedulerRegistry } from '@nestjs/schedule';
import { PausableQueue } from '../standby-mode';

/** Подделки приложения Nest для тестов ролей: очереди, расписание, DI. */

export const makeQueue = (
    name: string,
): PausableQueue & { pause: jest.Mock } => ({
    name,
    pause: jest.fn().mockResolvedValue(undefined),
});

/** Контейнер модулей: имя модуля → провайдеры (токен → { instance }). */
export const makeContainer = (
    modules: Record<string, Map<unknown, { instance: unknown }>>,
): ModulesContainer =>
    new Map(
        Object.entries(modules).map(([name, providers]) => [
            name,
            { providers },
        ]),
    ) as unknown as ModulesContainer;

export const makeRegistry = (opts: {
    cronJobs?: Map<string, { stop: jest.Mock }>;
    intervals?: string[];
    timeouts?: string[];
}) => {
    const registry = {
        getCronJobs: jest.fn(() => opts.cronJobs ?? new Map()),
        getIntervals: jest.fn(() => [...(opts.intervals ?? [])]),
        deleteInterval: jest.fn(),
        getTimeouts: jest.fn(() => [...(opts.timeouts ?? [])]),
        deleteTimeout: jest.fn(),
    };
    return registry as unknown as SchedulerRegistry & typeof registry;
};

/** Приложение, у которого `get` знает только перечисленные провайдеры. */
export const makeApp = (providers: Map<unknown, unknown>): INestApplication =>
    ({
        get: jest.fn((token: unknown) => {
            if (!providers.has(token)) {
                throw new Error('provider not found');
            }
            return providers.get(token);
        }),
    }) as unknown as INestApplication;

export const makeLogger = (): LoggerService & { warn: jest.Mock } =>
    ({
        warn: jest.fn(),
        log: jest.fn(),
        error: jest.fn(),
    }) as unknown as LoggerService & { warn: jest.Mock };

/** Приложение с одним кроном и одной очередью — и ручки, чтобы их проверить. */
export const makeAppWithCronAndQueue = () => {
    const job = { stop: jest.fn().mockResolvedValue(undefined) };
    const queue = makeQueue('calls');
    const container = makeContainer({
        Schedule: new Map<unknown, { instance: unknown }>([
            [
                SchedulerRegistry,
                {
                    instance: makeRegistry({
                        cronJobs: new Map([['sync', job]]),
                        intervals: ['poll-im'],
                        timeouts: ['warmup'],
                    }),
                },
            ],
        ]),
        M: new Map<unknown, { instance: unknown }>([
            ['BullQueue_calls', { instance: queue }],
        ]),
    });
    const app = makeApp(
        new Map<unknown, unknown>([[ModulesContainer, container]]),
    );
    return { app, job, queue };
};
