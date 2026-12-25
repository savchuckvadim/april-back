import {
    CALL_CLASS,
    CallContext,
    canWaitLong,
    getCallContext,
    goesAheadOfBackground,
    runAsAwaitedCallSource,
    runAsBackground,
    runAsCallSource,
    runAsHttpAnswer,
    runAsInteractive,
    runAsManagerAction,
    runWithCallContext,
} from '../call-context';

/**
 * Действие менеджера (решение владельца 24.12.2026): идёт впереди фона, а
 * метод Битрикса занят — ждёт и выполняется. Признак переходит вложенной
 * работе и не протекает в фон, который действие запускает.
 */

const HTTP_HOOK: CallContext = {
    callClass: CALL_CLASS.background,
    source: 'POST /event-sales/flow/deferred',
    answersHttpRequest: true,
};

describe('runAsManagerAction — работа начата действием менеджера', () => {
    it('копия текущего контекста с признаком: класс и подпись прежние, снаружи признака нет', () => {
        const [inner, outer] = runAsCallSource('queue:hook', 'Хук', () => [
            runAsManagerAction(() => getCallContext()),
            getCallContext(),
        ]);

        expect(inner).toEqual({
            callClass: CALL_CLASS.background,
            source: 'queue:hook',
            operation: 'Хук',
            managerAction: true,
        });
        expect(outer.managerAction).toBeUndefined();
    });

    it('признак виден после await', async () => {
        const seen = await runAsManagerAction(async () => {
            await new Promise(resolve => setImmediate(resolve));
            return getCallContext().managerAction;
        });

        expect(seen).toBe(true);
    });

    it('переходит вложенной работе: очередь, интерактив, ответ на HTTP', () => {
        const nested = runAsManagerAction(() => [
            runAsCallSource('inner', undefined, () => getCallContext()),
            runAsAwaitedCallSource('inner', undefined, () => getCallContext()),
            runAsInteractive('inner', () => getCallContext()),
            runAsHttpAnswer(() => getCallContext()),
        ]);

        expect(nested.map(context => context.managerAction)).toEqual([
            true,
            true,
            true,
            true,
        ]);
    });

    it('не протекает в фон, запущенный действием менеджера (runAsBackground)', async () => {
        const seen = await runAsManagerAction(() =>
            runAsBackground('refresh', async () => {
                await Promise.resolve();
                return getCallContext();
            }),
        );

        expect(seen).toEqual({
            callClass: CALL_CLASS.background,
            source: 'refresh',
        });
        expect(goesAheadOfBackground(seen)).toBe(false);
    });

    it('соседняя работа признака не получает', async () => {
        const [action, cron] = await Promise.all([
            runAsManagerAction(async () => {
                await new Promise(resolve => setImmediate(resolve));
                return getCallContext().managerAction;
            }),
            runAsCallSource('cron', undefined, async () => {
                await new Promise(resolve => setImmediate(resolve));
                return getCallContext().managerAction;
            }),
        ]);

        expect(action).toBe(true);
        expect(cron).toBeUndefined();
    });

    it('интерактив внутри ручки, держащей соединение, остаётся ответом на HTTP', () => {
        const seen = runWithCallContext(HTTP_HOOK, () =>
            runAsManagerAction(() =>
                runAsInteractive('inner', () => getCallContext()),
            ),
        );

        expect(seen.answersHttpRequest).toBe(true);
        expect(canWaitLong(seen)).toBe(false);
    });
});

describe('goesAheadOfBackground и canWaitLong', () => {
    const contextOf = (extra: Partial<CallContext>): CallContext => ({
        callClass: CALL_CLASS.background,
        source: 'test',
        ...extra,
    });
    const interactive = { callClass: CALL_CLASS.interactive };

    it.each<[string, Partial<CallContext>, boolean, boolean]>([
        ['обычный фон', {}, false, true],
        ['фон на HTTP', { answersHttpRequest: true }, false, false],
        ['ждёт человек', { awaitedByPerson: true }, true, false],
        ['интерактив', interactive, true, false],
        ['действие менеджера', { managerAction: true }, true, true],
        [
            'действие менеджера, интерактив по классу',
            { ...interactive, managerAction: true },
            true,
            true,
        ],
        [
            'действие менеджера на HTTP',
            { managerAction: true, answersHttpRequest: true },
            true,
            false,
        ],
    ])('%s', (_name, extra, ahead, waits) => {
        expect(goesAheadOfBackground(contextOf(extra))).toBe(ahead);
        expect(canWaitLong(contextOf(extra))).toBe(waits);
    });
});
