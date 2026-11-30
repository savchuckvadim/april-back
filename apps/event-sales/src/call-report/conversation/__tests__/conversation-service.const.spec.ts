import {
    CONVERSATION_CANDIDATE_RADIUS_HOURS,
    CONVERSATION_CANDIDATE_RADIUS_MS,
    CONVERSATION_CHECK_CACHE_TTL_SEC,
    CONVERSATION_CHECK_MAX_ATTEMPTS,
    CONVERSATION_MIN_RECORDS,
} from '../conversation-service.const';

/** Константы сервиса источника разбора: числа из задания. */
describe('константы сервиса источника разбора', () => {
    it('соседей ищем в отрезке ± 12 часов', () => {
        expect(CONVERSATION_CANDIDATE_RADIUS_HOURS).toBe(12);
        expect(CONVERSATION_CANDIDATE_RADIUS_MS).toBe(43_200_000);
    });

    it('на проверку пары — первый запрос и один повтор', () => {
        expect(CONVERSATION_CHECK_MAX_ATTEMPTS).toBe(2);
    });

    it('кэш проверок живёт 30 суток', () => {
        expect(CONVERSATION_CHECK_CACHE_TTL_SEC).toBe(2_592_000);
    });

    it('разговор — не меньше двух записей', () => {
        expect(CONVERSATION_MIN_RECORDS).toBe(2);
    });
});
