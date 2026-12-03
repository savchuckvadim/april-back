import type { TranscriptSegment } from '@lib/call-lib';
import {
    QUOTE_CHECK_BATCH_MAX,
    QUOTE_CHECK_RETRY_NOTE,
    quoteCheckKeyOf,
    type QuoteCheckRequest,
} from '../contracts/methodology-quote-check.contract';
import {
    CODE_DISPUTES,
    checkpoint,
    done,
    inTurn,
    makeDeps,
    methodologyOf,
    verify,
    type QuoteAnswer,
} from './call-focus-methodology-verify.fixture';
import { quoteCheckKeys } from './methodology-quote-check.fixture';

/** Обязательные ключи ответа запроса. */
const keysOf = (request: QuoteCheckRequest): unknown => request.schema.required;

const QUOTES = methodologyOf({ quotes: true });

/**
 * Повтор проверки цитат (03.12.2026): модель чаще всего оставляла ответ
 * пустым — по пунктам без ответа (или по всем, если ответ не разобран)
 * один повторный запрос со своими ключами с p1; что осталось и после него
 * — не спорное, но «не проверено».
 */
describe('verifyMethodologyOfDto: повтор по пропущенным пунктам', () => {
    it('пустой объект в ответе — повтор по всем пунктам, но не копия первого запроса; ответ получен: «не доказывает» — спорно', async () => {
        const deps = makeDeps(inTurn({}, { p1: false, p2: true }));

        const outcome = await verify(QUOTES, deps);

        expect(deps.call).toHaveBeenCalledTimes(2);
        const [[first], [retry]] = deps.call.mock.calls;
        expect(retry.codes).toEqual(['pres.tasks', 'pres.step']);
        expect(keysOf(retry)).toEqual(['p1', 'p2']);
        // Задание повтора начинается с пометки — при температуре 0 копия
        // первого запроса вернула бы тот же пустой ответ.
        expect(first.retry).toBe(false);
        expect(first.userContent.startsWith(QUOTE_CHECK_RETRY_NOTE)).toBe(
            false,
        );
        expect(retry.retry).toBe(true);
        expect(retry.userContent).toBe(
            `${QUOTE_CHECK_RETRY_NOTE}\n\n${first.userContent}`,
        );
        expect(retry.userContent).not.toBe(first.userContent);
        expect(outcome.verification).toEqual({
            disputes: { ...CODE_DISPUTES, 'pres.tasks': ['quote_not_proving'] },
        });
        expect(outcome.completions).toHaveLength(2);
        expect(deps.warn).not.toHaveBeenCalled();
    });

    it('после повтора всё ещё пусто — все пункты в quotesUnchecked, ни один не спорный', async () => {
        const deps = makeDeps(inTurn({}, {}));

        const outcome = await verify(QUOTES, deps);

        expect(deps.call).toHaveBeenCalledTimes(2);
        expect(outcome.verification).toEqual({
            disputes: CODE_DISPUTES,
            quotesUnchecked: ['pres.tasks', 'pres.step'],
        });
        expect(outcome.completions).toHaveLength(2);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'не ответила по 2 из 2 пунктов и после повтора — пункты pres.tasks, pres.step не спорные и не проверены',
            ),
        );
    });

    it('часть ключей пропущена — повтор только по пропущенным, ключи с p1; proves: false после повтора — quote_not_proving', async () => {
        const deps = makeDeps(inTurn({ p1: true }, { p1: false }));

        const outcome = await verify(QUOTES, deps);

        const retry = deps.call.mock.calls[1][0];
        expect(retry.codes).toEqual(['pres.step']);
        expect(keysOf(retry)).toEqual(['p1']);
        expect(retry.userContent).toContain(
            'ПУНКТ p1\nУтверждает: Пункт pres.step\n',
        );
        expect(retry.userContent).not.toContain('ПУНКТ p2');
        expect(retry.userContent).not.toContain('Пункт pres.tasks');
        expect(outcome.verification).toEqual({
            disputes: { ...CODE_DISPUTES, 'pres.step': ['quote_not_proving'] },
        });
    });

    it('не булево значение — пункта нет в ответе: повтор по нему, не ответила и там — «не проверено»', async () => {
        const deps = makeDeps(inTurn({ p1: 'нет', p2: true }, { p1: 'false' }));

        const outcome = await verify(QUOTES, deps);

        expect(deps.call.mock.calls[1][0].codes).toEqual(['pres.tasks']);
        expect(outcome.verification).toEqual({
            disputes: CODE_DISPUTES,
            quotesUnchecked: ['pres.tasks'],
        });
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('не ответила по 1 из 2 пунктов'),
        );
    });

    it('лишние ключи не читаются: ответ по своим ключам полный — без повтора', async () => {
        const deps = makeDeps(
            inTurn({ p1: true, p2: true, p3: false, code: 'pres.tasks' }),
        );

        const outcome = await verify(QUOTES, deps);

        expect(deps.call).toHaveBeenCalledTimes(1);
        expect(outcome.verification).toEqual({ disputes: CODE_DISPUTES });
    });

    it('сбой повторного запроса — одна тревога, по повтору; пропущенные «не проверены», предупреждение о частичном ответе не теряется', async () => {
        const failure = new Error('таймаут');
        const deps = makeDeps(request =>
            request.retry
                ? Promise.reject(failure)
                : Promise.resolve({ p2: false }),
        );

        const outcome = await verify(QUOTES, deps);

        expect(deps.settleFailure).toHaveBeenCalledTimes(1);
        expect(deps.settleFailure).toHaveBeenCalledWith(
            expect.objectContaining({ codes: ['pres.tasks'], retry: true }),
            failure,
        );
        expect(outcome).toEqual({
            verification: {
                disputes: {
                    ...CODE_DISPUTES,
                    'pres.step': ['quote_not_proving'],
                },
                quotesUnchecked: ['pres.tasks'],
            },
            completions: [expect.objectContaining({ result: { p2: false } })],
        });
        expect(deps.warn).toHaveBeenCalledTimes(1);
        expect(deps.warn).toHaveBeenCalledWith(
            'Проверка цитат методики: модель не ответила по 1 из 2 пунктов, повторный запрос не удался — пункты pres.tasks не спорные и не проверены',
        );
    });

    it('ответ не разобран, повтор не удался — в предупреждении и то и другое, тревога одна', async () => {
        const failure = new Error('таймаут');
        const deps = makeDeps(request =>
            request.retry ? Promise.reject(failure) : Promise.resolve('нет'),
        );

        const outcome = await verify(QUOTES, deps);

        expect(deps.settleFailure).toHaveBeenCalledTimes(1);
        expect(outcome.verification?.quotesUnchecked).toEqual([
            'pres.tasks',
            'pres.step',
        ]);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'не ответила по 2 из 2 пунктов (ответ модели не разобран), повторный запрос не удался — пункты pres.tasks, pres.step',
            ),
        );
    });
});

describe(`verifyMethodologyOfDto: больше ${QUOTE_CHECK_BATCH_MAX} найденных цитат`, () => {
    const count = QUOTE_CHECK_BATCH_MAX + 2;
    const segments: TranscriptSegment[] = Array.from(
        { length: count },
        (_, index) => ({
            startSec: index * 5,
            endSec: index * 5 + 4,
            speaker: 'manager',
            text: `Менеджер назвал пункт номер ${index} подробно и ясно.`,
        }),
    );
    const checkpoints = segments.map((_, index) => checkpoint(`c${index}`));
    const pass = {
        checkpoints: checkpoints.map((item, index) =>
            done(item.code, `назвал пункт номер ${index} подробно`),
        ),
        spirals: null,
    };
    const last = [`c${count - 2}`, `c${count - 1}`];
    /** Полный ответ запросу: доказаны все пункты, кроме c3. */
    const allButC3 = (request: QuoteCheckRequest): Promise<unknown> =>
        Promise.resolve(
            Object.fromEntries(
                request.codes.map((code, index): [string, boolean] => [
                    quoteCheckKeyOf(index),
                    code !== 'c3',
                ]),
            ),
        );
    const run = async (answer: QuoteAnswer) => {
        const deps = makeDeps(answer);
        const outcome = await verify(
            methodologyOf({ quotes: true }, checkpoints),
            deps,
            pass,
            segments,
        );
        return { deps, outcome };
    };

    it('ключи в каждом запросе свои с p1; повтор — только по пропущенным своего запроса', async () => {
        const { deps, outcome } = await run(request => {
            if (request.codes.length === QUOTE_CHECK_BATCH_MAX) {
                return allButC3(request);
            }
            // Второй запрос: ответ только по первому (p1); пропущен
            // последний — в исходном запросе p2, в повторе он p1. Разбор
            // повтора по ключам исходного запроса отдал бы ответ первому.
            return Promise.resolve(
                request.retry ? { p1: false } : { p1: true },
            );
        });

        expect(outcome.verification).toEqual({
            disputes: {
                c3: ['quote_not_proving'],
                [last[1]]: ['quote_not_proving'],
            },
        });
        const requests = deps.call.mock.calls.map(([request]) => request);
        expect(requests.map(request => request.codes)).toEqual([
            checkpoints.slice(0, QUOTE_CHECK_BATCH_MAX).map(item => item.code),
            last,
            [last[1]],
        ]);
        expect(requests.map(keysOf)).toEqual([
            quoteCheckKeys(QUOTE_CHECK_BATCH_MAX),
            ['p1', 'p2'],
            ['p1'],
        ]);
        expect(requests[1].userContent).toContain(
            `ПУНКТ p2\nУтверждает: Пункт ${last[1]}\n`,
        );
        expect(requests[2].userContent).toContain(
            `ПУНКТ p1\nУтверждает: Пункт ${last[1]}\n`,
        );
    });

    it('сбой одного запроса не трогает другие и не повторяется', async () => {
        const { deps, outcome } = await run(request =>
            request.codes.length === QUOTE_CHECK_BATCH_MAX
                ? allButC3(request)
                : Promise.reject(new Error('таймаут')),
        );

        expect(outcome.verification).toEqual({
            disputes: { c3: ['quote_not_proving'] },
            quotesUnchecked: last,
        });
        expect(
            deps.call.mock.calls.map(([request]) => request.codes.length),
        ).toEqual([QUOTE_CHECK_BATCH_MAX, 2]);
    });
});
