import { LLM_INTEGER_SETTING_RULES } from '@lib/vendor-settings';
import { CONVERSATION_WINDOW_MIN } from '../conversation.const';
import { conversationSettingsOf } from '../conversation-settings.util';

/**
 * Настройки склейки записей: разбор прочитанных значений и согласованность
 * умолчания с константой приложения (одно место правды).
 */

/** Умолчания: склейка выключена, окно 30 минут, другие карточки — выключено, 10 минут. */
const DEFAULTS = {
    mode: 'off',
    windowMin: 30,
    windowSec: 1800,
    otherEntityMode: 'off',
    otherEntityWindowSec: 600,
};

describe('conversationSettingsOf', () => {
    it('ничего не задано — режим выключен, окно 30 минут; другие карточки выключены, пауза 10 минут', () => {
        expect(conversationSettingsOf({})).toEqual(DEFAULTS);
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
                CALL_CONVERSATION_OTHER_ENTITY_MODE: null,
                CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN: null,
            }),
        ).toEqual(DEFAULTS);
    });

    it('заданные значения действуют: режим on, окно в минутах и секундах', () => {
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_MODE: 'on',
                CALL_CONVERSATION_WINDOW_MIN: '45',
            }),
        ).toEqual({ ...DEFAULTS, mode: 'on', windowMin: 45, windowSec: 2700 });
    });

    it('пробелы вокруг режима не мешают', () => {
        expect(
            conversationSettingsOf({ CALL_CONVERSATION_MODE: ' on ' }).mode,
        ).toBe('on');
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_OTHER_ENTITY_MODE: ' shadow ',
            }).otherEntityMode,
        ).toBe('shadow');
    });

    it('мусор вместо режима — выключено; вместо числа — умолчание', () => {
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_MODE: 'включить',
                CALL_CONVERSATION_WINDOW_MIN: 'долго',
                CALL_CONVERSATION_OTHER_ENTITY_MODE: 'тень',
                CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN: 'чуть-чуть',
            }),
        ).toEqual(DEFAULTS);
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

    it('режимы другой карточки: shadow и on', () => {
        for (const mode of ['shadow', 'on', 'off']) {
            expect(
                conversationSettingsOf({
                    CALL_CONVERSATION_OTHER_ENTITY_MODE: mode,
                }).otherEntityMode,
            ).toBe(mode);
        }
    });

    it('пауза для другой карточки — из настройки, но не шире окна склейки', () => {
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN: '7',
            }).otherEntityWindowSec,
        ).toBe(420);
        expect(
            conversationSettingsOf({
                CALL_CONVERSATION_WINDOW_MIN: '5',
                CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN: '10',
            }).otherEntityWindowSec,
        ).toBe(300);
    });
});
