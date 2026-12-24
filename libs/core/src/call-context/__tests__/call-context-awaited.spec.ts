import {
    CALL_CLASS,
    getCallContext,
    isAwaitedByPerson,
    runAsAwaitedCallSource,
    runAsCallSource,
    runAsInteractive,
} from '../call-context';

describe('runAsAwaitedCallSource — работа, результат которой ждёт человек', () => {
    it('класс остаётся фоновым, признак «ждёт человек» стоит', () => {
        const seen = runAsAwaitedCallSource('queue:kpi-report', 'Отчёт', () =>
            getCallContext(),
        );

        expect(seen).toEqual({
            callClass: CALL_CLASS.background,
            source: 'queue:kpi-report',
            operation: 'Отчёт',
            awaitedByPerson: true,
        });
    });

    it('признак наследуется асинхронной работой внутри', async () => {
        const seen = await runAsAwaitedCallSource(
            'queue',
            undefined,
            async () => {
                await new Promise(resolve => setImmediate(resolve));
                return getCallContext().awaitedByPerson;
            },
        );

        expect(seen).toBe(true);
    });

    it('соседняя задача и обычный фон признака не получают', async () => {
        const [awaited, plain, neighbour] = await Promise.all([
            runAsAwaitedCallSource('a', undefined, async () => {
                await new Promise(resolve => setImmediate(resolve));
                return getCallContext().awaitedByPerson;
            }),
            runAsCallSource('b', undefined, async () => {
                await new Promise(resolve => setImmediate(resolve));
                return getCallContext().awaitedByPerson;
            }),
            runAsInteractive('c', () => getCallContext().awaitedByPerson),
        ]);

        expect(awaited).toBe(true);
        expect(plain).toBeUndefined();
        expect(neighbour).toBeUndefined();
        expect(getCallContext().awaitedByPerson).toBeUndefined();
    });

    it('вложенный runAsCallSource признак не наследует', () => {
        const nested = runAsAwaitedCallSource('outer', 'Отчёт', () =>
            runAsCallSource('inner', undefined, () => getCallContext()),
        );

        expect(nested.awaitedByPerson).toBeUndefined();
        expect(nested.operation).toBe('Отчёт');
    });
});

describe('isAwaitedByPerson — ждёт ли результат человек', () => {
    it('интерактив и фон с признаком — да; обычный фон и работа без разметки — нет', () => {
        expect(runAsInteractive('GET /card', () => isAwaitedByPerson())).toBe(
            true,
        );
        expect(
            runAsAwaitedCallSource('queue:kpi-report', undefined, () =>
                isAwaitedByPerson(),
            ),
        ).toBe(true);
        expect(
            runAsCallSource('cron:digest', undefined, () =>
                isAwaitedByPerson(),
            ),
        ).toBe(false);
        expect(isAwaitedByPerson()).toBe(false);
    });

    it('принимает и явный контекст', () => {
        expect(
            isAwaitedByPerson({
                callClass: CALL_CLASS.background,
                source: 'queue',
                awaitedByPerson: true,
            }),
        ).toBe(true);
        expect(
            isAwaitedByPerson({
                callClass: CALL_CLASS.background,
                source: 'queue',
                awaitedByPerson: false,
            }),
        ).toBe(false);
    });
});
