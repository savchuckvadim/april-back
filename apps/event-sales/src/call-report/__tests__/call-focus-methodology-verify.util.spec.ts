import { LlmUnavailableError } from '@lib/llm-gateway';
import {
    QUOTE_CHECK_SCHEMA_NAME,
    type QuoteCheckRequest,
} from '../contracts/methodology-quote-check.contract';
import {
    quoteCheckDepsOf,
    verifyMethodologyOfDto,
} from '../services/call-focus-methodology-verify.util';
import {
    CODE_DISPUTES,
    DTO,
    PASS,
    SEGMENTS,
    answering,
    completion,
    makeDeps,
    methodologyOf,
    verify,
} from './call-focus-methodology-verify.fixture';

/**
 * Проверка вердиктов перед расчётом методики (02.12.2026): код по
 * репликам, затем (verify.quotes) модель по найденным цитатам; сбой
 * запроса не роняет разбор. Повтор по пропущенным пунктам —
 * call-focus-methodology-verify.retry.spec.ts.
 */
describe('verifyMethodologyOfDto', () => {
    it('без verify — ничего: ни итога проверки, ни запросов', async () => {
        const deps = makeDeps(answering({}));
        const outcome = await verify(methodologyOf(undefined), deps);
        expect(outcome).toEqual({ completions: [] });
        expect(deps.call).not.toHaveBeenCalled();
        expect(
            await verifyMethodologyOfDto(
                {
                    dto: DTO,
                    resolved: null,
                    passResult: PASS,
                    talkRatioMax: null,
                    segments: SEGMENTS,
                },
                deps,
            ),
        ).toEqual({ completions: [] });
    });

    it('verify без quotes — только проверки кодом, модель не зовётся', async () => {
        const deps = makeDeps(answering({}));
        const outcome = await verify(methodologyOf({}), deps);
        expect(outcome).toEqual({
            verification: { disputes: CODE_DISPUTES },
            completions: [],
        });
        expect(deps.call).not.toHaveBeenCalled();
    });

    it('quotes: модель спрашивается только по найденным неспорным цитатам; «не доказывает» — спорно, ответ полный — без повтора', async () => {
        const deps = makeDeps(
            answering({ 'pres.tasks': false, 'pres.step': true }),
        );
        const outcome = await verify(methodologyOf({ quotes: true }), deps);

        expect(deps.call).toHaveBeenCalledTimes(1);
        const [request] = deps.call.mock.calls[0];
        expect(request.codes).toEqual(['pres.tasks', 'pres.step']);
        expect(request.schema.required).toEqual(['p1', 'p2']);
        expect(request.userContent).toContain(
            'Реплика после: Клиент: Бюджет у нас примерно сто тысяч в год.',
        );
        expect(outcome.verification).toEqual({
            disputes: { ...CODE_DISPUTES, 'pres.tasks': ['quote_not_proving'] },
        });
        expect(outcome.completions).toHaveLength(1);
        expect(deps.warn).not.toHaveBeenCalled();
    });

    it('пропавший пункт и после повтора — не спорный, но «не проверено», в журнале «не ответила по N из M»', async () => {
        const deps = makeDeps(answering({ 'pres.tasks': false }));
        const outcome = await verify(methodologyOf({ quotes: true }), deps);

        expect(outcome.verification).toEqual({
            disputes: { ...CODE_DISPUTES, 'pres.tasks': ['quote_not_proving'] },
            quotesUnchecked: ['pres.step'],
        });
        expect(outcome.completions).toHaveLength(2);
        expect(deps.warn).toHaveBeenCalledTimes(1);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'не ответила по 1 из 2 пунктов и после повтора — пункты pres.step',
            ),
        );
    });

    it('запрос не удался — без повтора: ничего не помечено моделью, коды — в quotesUnchecked', async () => {
        const failure = new Error('таймаут');
        const deps = makeDeps(() => Promise.reject(failure));
        const outcome = await verify(methodologyOf({ quotes: true }), deps);

        expect(deps.call).toHaveBeenCalledTimes(1);
        expect(deps.settleFailure).toHaveBeenCalledWith(
            expect.objectContaining({ codes: ['pres.tasks', 'pres.step'] }),
            failure,
        );
        expect(outcome).toEqual({
            verification: {
                disputes: CODE_DISPUTES,
                quotesUnchecked: ['pres.tasks', 'pres.step'],
            },
            completions: [],
        });
        // Сбой уже в журнале (settleFailure) — «не ответила» не пишется.
        expect(deps.warn).not.toHaveBeenCalled();
    });

    it('мусор вместо ответа и в повторе — пункты не проверены, расход обоих запросов учтён', async () => {
        const deps = makeDeps(() => Promise.resolve('нет'));
        const outcome = await verify(methodologyOf({ quotes: true }), deps);

        expect(deps.call).toHaveBeenCalledTimes(2);
        expect(deps.call.mock.calls[1][0].codes).toEqual([
            'pres.tasks',
            'pres.step',
        ]);
        expect(outcome.verification).toEqual({
            disputes: CODE_DISPUTES,
            quotesUnchecked: ['pres.tasks', 'pres.step'],
        });
        expect(outcome.completions).toHaveLength(2);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'не ответила по 2 из 2 пунктов и после повтора (ответ модели не разобран)',
            ),
        );
    });
});

describe('quoteCheckDepsOf', () => {
    it('тот же шлюз, домен и модель, тревога отложена; сбой на поставщике — одна тревога, журнал с доменом', async () => {
        const llm = {
            structuredCompletionWithUsage: jest
                .fn()
                .mockResolvedValue(completion({ p1: true })),
            reportExhausted: jest.fn().mockResolvedValue(undefined),
        };
        const warn = jest.fn();
        const deps = quoteCheckDepsOf(
            llm as never,
            'gsr.bitrix24.ru',
            'bitrix/own',
            warn,
        );
        const request: QuoteCheckRequest = {
            items: [],
            codes: ['a'],
            retry: false,
            prompt: 'ПРОМПТ',
            userContent: 'ПУНКТЫ',
            schema: { type: 'object' },
        };

        await deps.call(request);
        expect(llm.structuredCompletionWithUsage).toHaveBeenCalledWith(
            'ПРОМПТ',
            'ПУНКТЫ',
            QUOTE_CHECK_SCHEMA_NAME,
            { type: 'object' },
            'gsr.bitrix24.ru',
            { model: 'bitrix/own', deferExhaustedAlert: true },
        );

        await deps.settleFailure(
            request,
            new LlmUnavailableError('никто не ответил', [
                { provider: 'vibecode', transient: true },
            ]),
        );
        expect(llm.reportExhausted).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            'Запрос проверки цитат методики (пунктов 1, спорными не помечены) не выполнен (gsr.bitrix24.ru): никто не ответил',
        );

        deps.warn('сообщение');
        expect(warn).toHaveBeenLastCalledWith('сообщение (gsr.bitrix24.ru)');
    });

    it('сбой повторного запроса подписан как повторный', async () => {
        const warn = jest.fn();
        const deps = quoteCheckDepsOf(
            {
                structuredCompletionWithUsage: jest.fn(),
                reportExhausted: jest.fn().mockResolvedValue(undefined),
            } as never,
            'gsr.bitrix24.ru',
            undefined,
            warn,
        );

        await deps.settleFailure(
            {
                items: [],
                codes: ['a', 'b'],
                retry: true,
                prompt: 'ПРОМПТ',
                userContent: 'ПУНКТЫ',
                schema: { type: 'object' },
            },
            new Error('таймаут'),
        );

        expect(warn).toHaveBeenCalledWith(
            'Повторный запрос проверки цитат методики (пунктов 2, спорными не помечены) не выполнен (gsr.bitrix24.ru): таймаут',
        );
    });
});
