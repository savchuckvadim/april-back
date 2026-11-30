import { formatConversationLog } from '../conversation-log.util';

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
