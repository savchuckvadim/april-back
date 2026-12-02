import {
    formatConversationLog,
    formatPairCheckLog,
    type ConversationPairCheckFacts,
} from '../conversation-log.util';

/** Строка журнала по найденному разговору: домен, записи, паузы, проверки. */
describe('formatConversationLog', () => {
    it('домен, номера записей по порядку, паузы в секундах, проверки у модели и из кэша', () => {
        expect(
            formatConversationLog({
                domain: 'garant.bitrix24.ru',
                transcriptionIds: [101, 102, 103],
                gapsSec: [45, 600],
                requests: 3,
                cacheHits: 1,
            }),
        ).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru): ' +
                'записи 101, 102, 103; паузы 45 с, 600 с; ' +
                'проверок у модели 3, из кэша 1',
        );
    });

    it('неизвестная пауза подписана словом', () => {
        expect(
            formatConversationLog({
                domain: 'd',
                transcriptionIds: [1, 2],
                gapsSec: [null],
                requests: 0,
                cacheHits: 1,
            }),
        ).toContain('паузы неизвестна;');
    });
});

/** Строка журнала по проверке одной пары записей. */
describe('formatPairCheckLog', () => {
    const facts = (
        over: Partial<ConversationPairCheckFacts> = {},
    ): ConversationPairCheckFacts => ({
        domain: 'garant.bitrix24.ru',
        previousId: 5386,
        nextId: 5387,
        answer: {
            continuation: false,
            confidence: 'high',
            reason: 'стороны попрощались',
        },
        glued: false,
        cached: false,
        otherEntity: null,
        ...over,
    });

    it('отказ: номера пары, ответ, уверенность и пояснение модели', () => {
        expect(formatPairCheckLog(facts())).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), проверка записей 5386 и 5387: ' +
                'ответ «нет», уверенность high: стороны попрощались — записи считаются отдельными разговорами',
        );
    });

    it('«да», но неуверенно — видно и ответ, и уверенность', () => {
        expect(
            formatPairCheckLog(
                facts({
                    answer: {
                        continuation: true,
                        confidence: 'low',
                        reason: 'судить не по чему',
                    },
                }),
            ),
        ).toContain(
            'ответ «да», уверенность low: судить не по чему — записи считаются отдельными разговорами',
        );
    });

    it('сбой модели — «проверка не удалась»', () => {
        expect(formatPairCheckLog(facts({ answer: null }))).toContain(
            'проверка записей 5386 и 5387: проверка не удалась (сбой модели) — записи считаются отдельными разговорами',
        );
    });

    it('ответ из кэша помечен; пустое пояснение и неизвестная уверенность не ломают строку', () => {
        expect(
            formatPairCheckLog(
                facts({
                    cached: true,
                    answer: {
                        continuation: false,
                        confidence: null,
                        reason: '',
                    },
                }),
            ),
        ).toContain(
            'проверка записей 5386 и 5387 (из кэша): ответ «нет», уверенность не указана — записи',
        );
    });

    it('разные сущности CRM — отдельная пометка; склеенная пара так и подписана', () => {
        expect(
            formatPairCheckLog(
                facts({
                    glued: true,
                    answer: {
                        continuation: true,
                        confidence: 'high',
                        reason: 'перезвонил после сбоя демонстрации',
                    },
                    otherEntity: {
                        previous: 'deal:9001',
                        next: 'contact:55',
                    },
                }),
            ),
        ).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), проверка записей 5386 и 5387: ' +
                'ответ «да», уверенность high: перезвонил после сбоя демонстрации — записи склеиваются; ' +
                'кандидат по ослабленному ключу — разные сущности CRM (deal:9001 и contact:55)',
        );
    });
});
