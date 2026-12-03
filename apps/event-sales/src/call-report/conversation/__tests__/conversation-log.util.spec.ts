import {
    formatConversationLog,
    formatConversationSpendLog,
    formatOverlongJoinedLog,
    formatOverlongLog,
    formatPairCheckLog,
    formatShadowCheckLog,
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

/** Строки журнала по проверке пары: без пояснения модели. */
describe('formatPairCheckLog и formatShadowCheckLog', () => {
    const facts = (
        over: Partial<ConversationPairCheckFacts> = {},
    ): ConversationPairCheckFacts => ({
        domain: 'garant.bitrix24.ru',
        previousId: 5386,
        nextId: 5387,
        answer: {
            continuation: false,
            confidence: 'high',
            reason: 'Мария из ООО «Ромашка» сказала «до свидания»',
        },
        glued: false,
        cached: false,
        otherEntity: null,
        ...over,
    });

    it('отказ: номера пары, ответ и уверенность; пояснения модели в строке нет', () => {
        const line = formatPairCheckLog(facts());

        expect(line).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), проверка записей 5386 и 5387: ' +
                'ответ «нет», уверенность high — записи считаются отдельными разговорами',
        );
        expect(line).not.toMatch(/Мария|Ромашка|до свидания/);
    });

    it('«да», но неуверенно; сбой модели; ответ из кэша без уверенности', () => {
        expect(
            formatPairCheckLog(
                facts({
                    answer: {
                        continuation: true,
                        confidence: 'low',
                        reason: '',
                    },
                }),
            ),
        ).toContain('ответ «да», уверенность low — записи считаются');
        expect(formatPairCheckLog(facts({ answer: null }))).toContain(
            'проверка записей 5386 и 5387: проверка не удалась (сбой модели) — записи считаются отдельными разговорами',
        );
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
            'проверка записей 5386 и 5387 (из кэша): ответ «нет», уверенность не указана',
        );
    });

    it('разные карточки CRM — пометка с сущностями; склеенная пара так и подписана', () => {
        expect(
            formatPairCheckLog(
                facts({
                    glued: true,
                    answer: {
                        continuation: true,
                        confidence: 'high',
                        reason: 'перезвонил Марии',
                    },
                    otherEntity: {
                        previous: 'deal:9001',
                        next: 'contact:55',
                    },
                }),
            ),
        ).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), проверка записей 5386 и 5387: ' +
                'ответ «да», уверенность high — записи склеиваются; ' +
                'разные карточки CRM (deal:9001 и contact:55)',
        );
    });

    it('теневая проверка: была бы склейка, записи не склеиваются; без пояснения и без пометки кэша', () => {
        const { domain, previousId, nextId, answer } = facts();
        const line = formatShadowCheckLog({
            domain,
            previousId,
            nextId,
            answer,
            glued: true,
            otherEntity: { previous: 'deal:9001', next: 'contact:55' },
        });

        expect(line).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), теневая проверка записей 5386 и 5387; ' +
                'разные карточки CRM (deal:9001 и contact:55): ответ «нет», уверенность high — ' +
                'была бы склейка: да; записи не склеиваются',
        );
        expect(line).not.toContain('Мария');
    });
});

describe('formatOverlongLog и formatOverlongJoinedLog', () => {
    const facts = {
        domain: 'garant.bitrix24.ru',
        transcriptionId: 5387,
        length: 6,
    };

    it('своя цепочка длиннее предела — не разговор', () => {
        expect(formatOverlongLog(facts)).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru): рядом с записью 5387 6 записей подряд, больше 5 — это не разговор, запись разбирается отдельно',
        );
    });

    it('сцепка с другими карточками длиннее предела — берётся только своя цепочка', () => {
        expect(formatOverlongJoinedLog({ ...facts, shadow: false })).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), запись 5387: сцепка с записями других карточек — 6 записей, больше 5 — берётся только цепочка своей карточки',
        );
    });

    it('то же в теневой проверке — «так было бы», пары других карточек не проверяются', () => {
        expect(formatOverlongJoinedLog({ ...facts, shadow: true })).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), теневая проверка, запись 5387: сцепка с записями других карточек — 6 записей, больше 5 — была бы взята только цепочка своей карточки, пары других карточек не проверяются',
        );
    });
});

describe('formatConversationSpendLog', () => {
    it('склейки нет: проверки у модели, из кэша и токены', () => {
        expect(
            formatConversationSpendLog({
                domain: 'garant.bitrix24.ru',
                transcriptionId: 5387,
                kind: 'miss',
                requests: 2,
                cacheHits: 1,
                tokens: 840,
            }),
        ).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), запись 5387: склейки нет; ' +
                'проверок у модели 2, из кэша 1, токенов 840',
        );
    });

    it('теневые проверки — своей строкой: в расход разбора не входят', () => {
        expect(
            formatConversationSpendLog({
                domain: 'garant.bitrix24.ru',
                transcriptionId: 5387,
                kind: 'shadow',
                requests: 1,
                cacheHits: 0,
                tokens: 120,
            }),
        ).toBe(
            'Разговор из нескольких записей (garant.bitrix24.ru), запись 5387: теневые проверки, в расход разбора не входят; ' +
                'проверок у модели 1, из кэша 0, токенов 120',
        );
    });
});
