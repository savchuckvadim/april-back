import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Request, Response } from 'express';
import { defer, lastValueFrom, throwError } from 'rxjs';
import { BackgroundCallsInterceptor } from '../background-calls.interceptor';
import {
    CALL_CLASS,
    getCallContext,
    runAsBackground,
    runAsCallSource,
    runAsHttpAnswer,
    runAsInteractive,
} from '../call-context';
import { interactiveCallContextMiddleware } from '../call-context.middleware';

describe('класс работы в асинхронном контексте', () => {
    it('без разметки вызов считается фоновым', () => {
        expect(getCallContext()).toEqual({
            callClass: CALL_CLASS.background,
            source: 'unmarked',
        });
    });

    it('класс виден внутри работы, в том числе после await', async () => {
        const seen = await runAsInteractive(
            'POST /api/duplicates/details',
            async () => {
                await Promise.resolve();
                await new Promise(resolve => setImmediate(resolve));
                return getCallContext();
            },
        );

        expect(seen).toEqual({
            callClass: CALL_CLASS.interactive,
            source: 'POST /api/duplicates/details',
        });
    });

    it('свой таймаут обращения виден внутри работы; без него ключа нет', () => {
        const withTimeout = runAsInteractive(
            'queue:event-sales-flow',
            () => getCallContext(),
            { requestTimeoutMs: 90_000 },
        );
        const plain = runAsInteractive('route', () => getCallContext());

        expect(withTimeout).toEqual({
            callClass: CALL_CLASS.interactive,
            source: 'queue:event-sales-flow',
            requestTimeoutMs: 90_000,
        });
        expect('requestTimeoutMs' in plain).toBe(false);
    });

    it('параллельные работы не видят класс друг друга', async () => {
        const [manager, cron] = await Promise.all([
            runAsInteractive('route', async () => {
                await new Promise(resolve => setTimeout(resolve, 5));
                return getCallContext().callClass;
            }),
            runAsBackground('cron', async () => {
                await Promise.resolve();
                return getCallContext().callClass;
            }),
        ]);

        expect(manager).toBe(CALL_CLASS.interactive);
        expect(cron).toBe(CALL_CLASS.background);
    });

    it('класс можно понизить внутри запроса — вебхук робота в HTTP', () => {
        const inner = runAsInteractive('route', () =>
            runAsBackground('hook', () => getCallContext()),
        );

        expect(inner).toEqual({
            callClass: CALL_CLASS.background,
            source: 'hook',
        });
    });

    it('после работы контекст не остаётся', () => {
        runAsInteractive('route', () => undefined);

        expect(getCallContext().callClass).toBe(CALL_CLASS.background);
    });
});

describe('HTTP-запрос — интерактив', () => {
    it('обработчик запроса видит интерактивный класс и свой маршрут', () => {
        let seen: ReturnType<typeof getCallContext> | null = null;

        interactiveCallContextMiddleware(
            { method: 'POST', path: '/api/duplicates/details' } as Request,
            {} as Response,
            () => {
                seen = getCallContext();
            },
        );

        expect(seen).toEqual({
            callClass: CALL_CLASS.interactive,
            source: 'POST /api/duplicates/details',
        });
    });

    it('фон, запущенный из запроса без ожидания, наследует класс — и обязан понизить его сам', async () => {
        const classes: string[] = [];
        const detached: Promise<void>[] = [];

        interactiveCallContextMiddleware(
            { method: 'POST', path: '/api/deal-audit/run-now' } as Request,
            {} as Response,
            () => {
                // Забыли понизить — работа осталась интерактивной.
                detached.push(
                    Promise.resolve().then(() => {
                        classes.push(getCallContext().callClass);
                    }),
                );
                // Правильно: фон помечает себя сам.
                detached.push(
                    runAsBackground('deal-audit', async () => {
                        await Promise.resolve();
                        classes.push(getCallContext().callClass);
                    }),
                );
            },
        );
        await Promise.all(detached);

        expect(classes.sort()).toEqual([
            CALL_CLASS.background,
            CALL_CLASS.interactive,
        ]);
    });
});

describe('BackgroundCallsInterceptor', () => {
    const httpContext = (method: string, path: string): ExecutionContext =>
        ({
            switchToHttp: () => ({ getRequest: () => ({ method, path }) }),
        }) as unknown as ExecutionContext;

    it('обработчик вебхука выполняется фоновым, хотя запрос пришёл по HTTP', async () => {
        const interceptor = new BackgroundCallsInterceptor();
        let seen: ReturnType<typeof getCallContext> | null = null;
        // Обработчик маршрута запускается при подписке — как в Nest.
        const handler: CallHandler = {
            handle: () =>
                defer(async () => {
                    await Promise.resolve();
                    seen = getCallContext();
                    return 'ok';
                }),
        };

        const result = await runAsInteractive(
            'POST /api/event-sales-hook',
            () =>
                lastValueFrom(
                    interceptor.intercept(
                        httpContext('POST', '/api/event-sales-hook/cold-call'),
                        handler,
                    ),
                ),
        );

        expect(result).toBe('ok');
        expect(seen).toEqual({
            callClass: CALL_CLASS.background,
            source: 'POST /api/event-sales-hook/cold-call',
            // Соединение ждёт ответа: ядро Битрикса не ставит долгих пауз.
            answersHttpRequest: true,
        });
    });

    it('помеченный метод внутри хука помнит, что соединение ждёт ответа', async () => {
        const interceptor = new BackgroundCallsInterceptor();
        let nested: ReturnType<typeof getCallContext> | null = null;
        const handler: CallHandler = {
            handle: () =>
                defer(() =>
                    Promise.resolve(
                        runAsCallSource('cron:manual', 'Крон', () => {
                            nested = getCallContext();
                            return 'ok';
                        }),
                    ),
                ),
        };

        await lastValueFrom(
            interceptor.intercept(
                httpContext('POST', '/api/cron/run'),
                handler,
            ),
        );

        expect(nested).toMatchObject({
            source: 'cron:manual',
            answersHttpRequest: true,
        });
        // Крон без HTTP признака не получает.
        expect(
            runAsCallSource('cron:x', undefined, () => getCallContext())
                .answersHttpRequest,
        ).toBeUndefined();
    });

    it('ошибка обработчика доходит до вызывающего', async () => {
        const interceptor = new BackgroundCallsInterceptor();
        const handler: CallHandler = {
            handle: () => throwError(() => new Error('сбой хука')),
        };

        await expect(
            lastValueFrom(
                interceptor.intercept(httpContext('POST', '/api/x'), handler),
            ),
        ).rejects.toThrow('сбой хука');
    });
});

describe('runAsHttpAnswer — общая сборка, которую подхватывают ручки', () => {
    it('копия текущего контекста с признаком HTTP: класс и описание прежние, внешний не меняется', async () => {
        const { inner, outer } = await runAsCallSource(
            'cron:call-report-scan',
            'Крон: разбор звонков',
            async () => {
                const seen = await runAsHttpAnswer(async () => {
                    await Promise.resolve();
                    return getCallContext();
                });
                return { inner: seen, outer: getCallContext() };
            },
        );

        expect(inner).toEqual({
            callClass: CALL_CLASS.background,
            source: 'cron:call-report-scan',
            operation: 'Крон: разбор звонков',
            answersHttpRequest: true,
        });
        // Остальная работа крона ждать сброса по-прежнему может.
        expect(outer.answersHttpRequest).toBeUndefined();
    });

    it('вне контекста — фон без разметки, но с признаком HTTP', () => {
        expect(runAsHttpAnswer(() => getCallContext())).toEqual({
            callClass: CALL_CLASS.background,
            source: 'unmarked',
            answersHttpRequest: true,
        });
        expect(getCallContext().answersHttpRequest).toBeUndefined();
    });
});
