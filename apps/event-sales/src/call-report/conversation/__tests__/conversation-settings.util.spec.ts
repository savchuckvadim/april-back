import { LLM_INTEGER_SETTING_RULES } from '@lib/vendor-settings';
import { CONVERSATION_WINDOW_MIN } from '../conversation.const';
import { conversationSettingsOf } from '../conversation-settings.util';

/**
 * Две настройки склейки записей: разбор прочитанных значений и согласованность
 * умолчания с константой приложения (одно место правды).
 */
describe('conversationSettingsOf', () => {
    it('ничего не задано — режим выключен, окно 30 минут (1800 секунд)', () => {
        expect(conversationSettingsOf({})).toEqual({
            mode: 'off',
            windowMin: 30,
            windowSec: 1800,
        });
    });

    it('умолчание окна совпадает с константой приложения', () => {
        expect(conversationSettingsOf({}).windowMin).toBe(
            CONVERSATION_WINDOW_MIN,
        );
    });

    it('все значения null — умолчания', () => {
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_MODE: null,
                CALL_CONVERSATION_WINDOW_MIN: null,
            }),
        ).toEqual(conversationSettingsOf({}));
    });

    it('заданные значения действуют: режим on, окно в минутах и секундах', () => {
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_MODE: 'on',
                CALL_CONVERSATION_WINDOW_MIN: '45',
            }),
        ).toEqual({ mode: 'on', windowMin: 45, windowSec: 2700 });
    });

    it('пробелы вокруг режима не мешают', () => {
        expect(
            conversationSettingsOf({ CALL_CONVERSATION_MODE: ' on ' }).mode,
        ).toBe('on');
    });

    it('мусор вместо режима — выключено; вместо числа — умолчание', () => {
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_MODE: 'включить',
                CALL_CONVERSATION_WINDOW_MIN: 'долго',
            }),
        ).toEqual({ mode: 'off', windowMin: 30, windowSec: 1800 });
        expect(
            conversationSettingsOf({ CALL_CONVERSATION_MODE: 'ON' }).mode,
        ).toBe('off');
        expect(
            conversationSettingsOf({ CALL_CONVERSATION_MODE: 'true' }).mode,
        ).toBe('off');
    });

    it('число вне диапазона — ближайшая граница', () => {
        const rule = LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_WINDOW_MIN;

        expect(
            conversationSettingsOf({ CALL_CONVERSATION_WINDOW_MIN: '1' }),
        ).toMatchObject({ windowMin: rule.min, windowSec: rule.min * 60 });
        expect(
            conversationSettingsOf({ CALL_CONVERSATION_WINDOW_MIN: '99999' }),
        ).toMatchObject({ windowMin: rule.max, windowSec: rule.max * 60 });
    });
});
