import { LLM_INTEGER_SETTING_RULES } from '@lib/vendor-settings';
import {
    CONVERSATION_CHECK_EDGE_CHARS,
    CONVERSATION_MAX_RECORDS,
    CONVERSATION_OVERLAP_TOLERANCE_SEC,
    CONVERSATION_REASON_MAX_CHARS,
    CONVERSATION_WINDOW_MIN,
    CONVERSATION_WINDOW_SEC,
} from '../conversation.const';

describe('константы склейки записей', () => {
    it('окно по умолчанию — 30 минут и равно умолчанию настройки вендора', () => {
        const rule = LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_WINDOW_MIN;

        expect(CONVERSATION_WINDOW_MIN).toBe(rule.defaultValue);
        expect(CONVERSATION_WINDOW_MIN).toBe(30);
        expect(CONVERSATION_WINDOW_SEC).toBe(30 * 60);
        expect(CONVERSATION_WINDOW_MIN).toBeGreaterThanOrEqual(rule.min);
        expect(CONVERSATION_WINDOW_MIN).toBeLessThanOrEqual(rule.max);
    });

    it('допуск на наложение — 60 секунд, записей не больше 5, в проверку по 2 000 знаков, пояснение до 300', () => {
        expect(CONVERSATION_OVERLAP_TOLERANCE_SEC).toBe(60);
        expect(CONVERSATION_MAX_RECORDS).toBe(5);
        expect(CONVERSATION_CHECK_EDGE_CHARS).toBe(2000);
        expect(CONVERSATION_REASON_MAX_CHARS).toBe(300);
    });
});
