import { Logger } from '@nestjs/common';
import {
    withoutSpeakerLabels,
    type ResolvedMethodology,
    type TranscriptSegment,
} from '@lib/call-lib';
import { QUOTE_CHECK_SCHEMA_NAME } from '../contracts/methodology-quote-check.contract';
import { CallFocusAnalysisService } from '../services/call-focus-analysis.service';
import { noLongCall } from './call-long-input.fake';
import {
    PLAIN_CONFIG,
    VERIFY_CONFIG,
    VERIFY_PASS_ANSWER,
    VERIFY_SEGMENTS,
    answerVerifyQuotes,
    resolvedOf,
} from './methodology-verify.fixture';

const DOMAIN = 'new.bitrix24.ru';
const USAGE = { promptTokens: 9000, completionTokens: 400, totalTokens: 9400 };

/** Схема запроса проверки цитат в объёме проверки ключей. */
type QuoteSchema = { required: string[] };

function makeService(
    resolved: ResolvedMethodology,
    quotes: (user: string) => Promise<unknown> = user =>
        Promise.resolve(answerVerifyQuotes(user)),
) {
    const answerOf = (schemaName: string, user: string): Promise<unknown> => {
        if (schemaName === QUOTE_CHECK_SCHEMA_NAME) return quotes(user);
        if (schemaName === 'call_focus_methodology') {
            return Promise.resolve(VERIFY_PASS_ANSWER);
        }
        return Promise.resolve(
            schemaName === 'call_focus_synthesis'
                ? { summary: 'Итог', score: 8 }
                : { sections: [] },
        );
    };
    const llm = {
        structuredCompletionWithUsage: jest.fn(
            async (
                _system: string,
                user: string,
                schemaName: string,
            ): Promise<unknown> => ({
                result: await answerOf(schemaName, user),
                usage: USAGE,
                model: 'bitrix/bitrixgpt-5.5',
                provider: 'vibecode',
            }),
        ),
        reportExhausted: jest.fn().mockResolvedValue(undefined),
    };
    const service = new CallFocusAnalysisService(
        llm as never,
        {
            collect: jest.fn((_domain: string, requests: { kind: string }[]) =>
                Promise.resolve(
                    requests.map(request => ({
                        kind: request.kind,
                        text: '',
                        chars: 0,
                        truncated: false,
                    })),
                ),
            ),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ types: {} }) } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ withCheckPresentation: false }),
        } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ presentationStrictness: 'strict' }),
        } as never,
        { resolve: jest.fn().mockResolvedValue(resolved) } as never,
        noLongCall() as never,
    );
    const quoteCalls = () =>
        (llm.structuredCompletionWithUsage.mock.calls as unknown[][]).filter(
            call => call[2] === QUOTE_CHECK_SCHEMA_NAME,
        );
    return { service, llm, quoteCalls };
}

const run = (
    service: CallFocusAnalysisService,
    segments?: readonly TranscriptSegment[],
) =>
    service.run(
        DOMAIN,
        '[01:00] Менеджер: итак',
        'presentation',
        undefined,
        segments ? { segments } : undefined,
    );

/**
 * Проверка вердиктов в штатном разборе (02.12.2026): по репликам, которые
 * видела модель, и одним запросом проверки цитат; спорные пункты — не
 * выполнены и не снимают ограничитель, расход проверки — в расходе разбора.
 */
describe('CallFocusAnalysisService: проверка вердиктов методики', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('спорные пункты с причинами — «не знаем»: не в счёте и не штрафуют, проверка цитат — в расходе', async () => {
        const { service, quoteCalls } = makeService(resolvedOf(VERIFY_CONFIG));

        const dto = await run(service, VERIFY_SEGMENTS);

        // Модель спрошена один раз — по двум найденным неспорным цитатам,
        // ответила по обоим: повтора нет.
        expect(quoteCalls()).toHaveLength(1);
        const [, user, , schema, domain, options] =
            quoteCalls()[0] as unknown as [
                string,
                string,
                string,
                QuoteSchema,
                string,
                { model?: string; deferExhaustedAlert?: boolean },
            ];
        expect(schema.required).toEqual(['p1', 'p2']);
        expect(user).toContain(
            'ПУНКТ p1\nУтверждает: Выяснил потребность клиента\n',
        );
        expect(user).toContain(
            'ПУНКТ p2\nУтверждает: Подменил совместный просмотр демо-доступом\n',
        );
        expect(user).toContain(
            'Реплика после: Клиент: Да, практика нам нужна каждый день.',
        );
        expect(domain).toBe(DOMAIN);
        expect(options.deferExhaustedAlert).toBe(true);

        const methodology = dto?.methodology;
        expect(
            methodology?.checkpoints.map(item => [
                item.code,
                item.status,
                item.disputeReasons ?? null,
            ]),
        ).toEqual([
            ['pres.needs', 'done', ['quote_not_proving']],
            ['pres.client_wants', 'done', ['wrong_speaker']],
            ['pres.step', 'done', ['quote_not_found']],
            ['pres.price', 'done', null],
            ['pres.demo_swap', 'done', null],
        ]);
        // В счёте только price: три проверки спорные.
        expect(methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            checkpointsDisputed: 3,
            errorsFound: 1,
            errorsChecked: 1,
        });
        expect(methodology?.quotesUnchecked).toBeUndefined();
        // Спорная потребность — «не знаем»: ограничитель «потребность не
        // выяснена» по ней не срабатывает, оценка не срезана.
        expect(dto?.capsTriggered?.map(cap => cap.code)).not.toContain(
            'cap.no_needs',
        );
        expect(dto?.score).toBe(8);
        // Четыре фокуса, синтез, проход методики и проверка цитат.
        expect(dto?.usage?.calls).toBe(7);
        expect(dto?.usage?.tokens).toBe(7 * 9400);
    });

    it('подписи говорящих сняты (или их нет) — «слова не той стороны» не ставится, пункт идёт в проверку моделью', async () => {
        const { service, quoteCalls } = makeService(resolvedOf(VERIFY_CONFIG));
        const stripped = withoutSpeakerLabels({
            segments: [...VERIFY_SEGMENTS],
        }).segments;

        const dto = await run(service, stripped ?? []);

        const byCode = new Map(
            (dto?.methodology?.checkpoints ?? []).map(item => [
                item.code,
                item,
            ]),
        );
        // Цитата нашлась, вердикта о стороне нет — её проверяет модель.
        const [, user, , schema] = quoteCalls()[0] as unknown as [
            string,
            string,
            string,
            QuoteSchema,
        ];
        expect(schema.required).toEqual(['p1', 'p2', 'p3']);
        expect(user).toContain(
            'ПУНКТ p2\nУтверждает: Клиент сказал, что хочет работать с системой\n',
        );
        // Модель по нему не ответила и после повтора (повтор — только по
        // нему, под p1): не спорный, но «не проверено».
        expect(quoteCalls()).toHaveLength(2);
        const [, retryUser, , retrySchema] = quoteCalls()[1] as unknown as [
            string,
            string,
            string,
            QuoteSchema,
        ];
        expect(retrySchema.required).toEqual(['p1']);
        expect(retryUser).toContain(
            'ПУНКТ p1\nУтверждает: Клиент сказал, что хочет работать с системой\n',
        );
        expect(byCode.get('pres.client_wants')).not.toHaveProperty('disputed');
        expect(dto?.methodology?.quotesUnchecked).toEqual([
            'pres.client_wants',
        ]);
        // Расход повтора — в расходе разбора.
        expect(dto?.usage?.calls).toBe(8);
        // «Цитата не найдена» от подписей не зависит.
        expect(byCode.get('pres.step')?.disputeReasons).toEqual([
            'quote_not_found',
        ]);
    });

    it('запрос проверки цитат не удался — разбор собран, пункты моделью не помечены, коды — в quotesUnchecked', async () => {
        const { service, quoteCalls } = makeService(
            resolvedOf(VERIFY_CONFIG),
            () => Promise.reject(new Error('таймаут')),
        );

        const dto = await run(service, VERIFY_SEGMENTS);

        // Сбой самого запроса не повторяется.
        expect(quoteCalls()).toHaveLength(1);
        expect(dto).not.toBeNull();
        expect(dto?.methodology?.quotesUnchecked).toEqual([
            'pres.needs',
            'pres.demo_swap',
        ]);
        expect(
            dto?.methodology?.checkpoints.find(
                item => item.code === 'pres.needs',
            ),
        ).not.toHaveProperty('disputed');
        expect(dto?.methodology?.checkpointsDisputed).toBe(2);
        expect(dto?.usage?.calls).toBe(6);
    });

    it('методика без verify — разбор тот же до байта с репликами и без, запроса проверки нет', async () => {
        const plain = makeService(resolvedOf(PLAIN_CONFIG));
        const withSegments = await run(plain.service, VERIFY_SEGMENTS);
        const withoutSegments = await run(
            makeService(resolvedOf(PLAIN_CONFIG)).service,
        );

        expect(plain.quoteCalls()).toHaveLength(0);
        expect(JSON.stringify(withSegments)).toBe(
            JSON.stringify(withoutSegments),
        );
        const methodology = withSegments?.methodology;
        expect(methodology).toMatchObject({
            checkpointsDone: 4,
            checkpointsTotal: 4,
        });
        expect(Object.keys(methodology ?? {})).not.toEqual(
            expect.arrayContaining(['checkpointsDisputed']),
        );
        for (const item of methodology?.checkpoints ?? []) {
            expect(item).not.toHaveProperty('disputed');
        }
        expect(withSegments?.usage?.calls).toBe(6);
    });
});
