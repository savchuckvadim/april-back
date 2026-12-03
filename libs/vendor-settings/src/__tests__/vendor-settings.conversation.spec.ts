import {
    CALL_CONVERSATION_MODE_DEFAULT,
    CALL_CONVERSATION_MODES,
    CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT,
    CALL_CONVERSATION_OTHER_ENTITY_MODES,
    CALL_CONVERSATION_SETTING_KEYS,
    CALL_CONVERSATION_SETTINGS,
    LLM_GATEWAY_SETTINGS,
    LLM_GATEWAY_SETTING_KEYS,
    LLM_INTEGER_SETTING_RULES,
} from '../vendor-settings.llm';
import {
    VENDOR_SETTING_GROUP_INFO,
    VENDOR_SETTING_KEYS,
    vendorSettingOf,
} from '../vendor-settings.registry';

/**
 * Несколько записей — один разговор: две настройки в группе шлюза модели
 * (26.11.2026). Общие проверки реестра (текст, пример, умолчание в
 * диапазоне, проверка чисел) — в vendor-settings.registry.spec.ts: новое
 * число попадает в них через LLM_INTEGER_SETTING_RULES.
 */
describe('реестр: несколько записей — один разговор', () => {
    const LATIN = /[A-Za-z]/;

    it('четыре настройки — в группе шлюза, не секреты; режим по умолчанию выключен', () => {
        expect([...CALL_CONVERSATION_SETTING_KEYS]).toEqual([
            'CALL_CONVERSATION_MODE',
            'CALL_CONVERSATION_WINDOW_MIN',
            'CALL_CONVERSATION_OTHER_ENTITY_MODE',
            'CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN',
        ]);
        for (const key of CALL_CONVERSATION_SETTING_KEYS) {
            expect(LLM_GATEWAY_SETTING_KEYS).toContain(key);
            expect(VENDOR_SETTING_KEYS).toContain(key);
            expect(vendorSettingOf(key).group).toBe('llm-gateway');
            expect(VENDOR_SETTING_GROUP_INFO['llm-gateway']).toBeDefined();
            expect(vendorSettingOf(key).secret).toBe(false);
        }
        expect([...CALL_CONVERSATION_MODES]).toEqual(['off', 'on']);
        expect(CALL_CONVERSATION_MODE_DEFAULT).toBe('off');
        expect(vendorSettingOf('CALL_CONVERSATION_MODE').defaultValue).toBe(
            'off',
        );
        expect(vendorSettingOf('CALL_CONVERSATION_MODE').example).toBe('off');
    });

    it('окно: 5…180 минут, по умолчанию 30; умолчание видно в админке', () => {
        expect(LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_WINDOW_MIN).toEqual({
            min: 5,
            max: 180,
            defaultValue: 30,
        });
        expect(
            vendorSettingOf('CALL_CONVERSATION_WINDOW_MIN').defaultValue,
        ).toBe('30');
        expect(vendorSettingOf('CALL_CONVERSATION_WINDOW_MIN').example).toBe(
            '30',
        );
    });

    it('проверка в админке: режим — off или on, окно — целое от 5 до 180', () => {
        const mode = vendorSettingOf('CALL_CONVERSATION_MODE').validate!;
        expect(mode('on')).toBeNull();
        expect(mode('off')).toBeNull();
        expect(mode('включено')).toBe('Допустимо: off или on');

        const windowRule = vendorSettingOf(
            'CALL_CONVERSATION_WINDOW_MIN',
        ).validate!;
        expect(windowRule('5')).toBeNull();
        expect(windowRule('30')).toBeNull();
        expect(windowRule('180')).toBeNull();
        expect(windowRule('4')).toBe('Нужно целое число от 5 до 180');
        expect(windowRule('181')).toBe('Нужно целое число от 5 до 180');
        expect(windowRule('полчаса')).toContain('Нужно целое число');
        expect(windowRule('2.5')).toContain('Нужно целое число');
    });

    it('тексты по смыслу постановки: что делает режим и когда запись считается продолжением', () => {
        const mode = vendorSettingOf('CALL_CONVERSATION_MODE');
        expect(mode.label).toBe('Несколько записей — один разговор');
        expect(mode.description).toContain(
            'Если связь оборвалась и разговор продолжился следующей записью, записи разбираются как один разговор.',
        );
        expect(mode.description).toContain(
            'Разбор стоит у последней записи, остальные показываются как её части.',
        );
        expect(mode.description).toContain(
            'Выключено — каждая запись разбирается отдельно, как раньше.',
        );

        const windowRule = vendorSettingOf('CALL_CONVERSATION_WINDOW_MIN');
        expect(windowRule.description).toContain(
            'Следующая запись того же менеджера по той же сделке считается продолжением, если началась не позже этого числа минут после конца предыдущей и модель подтвердила по тексту, что это тот же разговор.',
        );
    });

    it('тексты для админки по-русски: в названии и описании нет латиницы, в подсказке — только значения режима', () => {
        for (const key of CALL_CONVERSATION_SETTING_KEYS) {
            const setting = vendorSettingOf(key);
            expect(setting.label).not.toMatch(LATIN);
            expect(setting.description).not.toMatch(LATIN);
            expect(
                setting.howTo.replace(/\b(on|off|shadow)\b/g, ''),
            ).not.toMatch(LATIN);
        }
    });

    it('перезвон из другой карточки: off, shadow или on, по умолчанию off', () => {
        expect([...CALL_CONVERSATION_OTHER_ENTITY_MODES]).toEqual([
            'off',
            'shadow',
            'on',
        ]);
        expect(CALL_CONVERSATION_OTHER_ENTITY_MODE_DEFAULT).toBe('off');
        const mode = vendorSettingOf('CALL_CONVERSATION_OTHER_ENTITY_MODE');
        expect(mode.defaultValue).toBe('off');
        expect(mode.example).toBe('off');
        expect(mode.validate!('shadow')).toBeNull();
        expect(mode.validate!('on')).toBeNull();
        expect(mode.validate!('тень')).toBe('Допустимо: off или shadow или on');
        expect(mode.description).toContain(
            'Теневой режим — разбор идёт ровно как при выключенном',
        );
        expect(mode.description).toContain('каждая пара один раз');
        expect(mode.description).toContain('по умолчанию выключено');
    });

    it('подсказка режима: ответы тени пригодятся после включения; выключать — при пустой очереди разборов', () => {
        const mode = vendorSettingOf('CALL_CONVERSATION_OTHER_ENTITY_MODE');

        expect(mode.description).toContain(
            'Ответы теневой проверки сохраняются на 30 дней: после переключения на «включено» по этим парам модель заново не спрашивается.',
        );
        expect(mode.howTo).toContain(
            'Выключать после «включено» лучше, когда очередь разборов пуста: уже поставленный разбор склеит записи по прежнему решению, а если рядом есть запись в той же карточке, ранняя запись может остаться без разбора.',
        );
    });

    it('настройки склейки — в группе шлюза модели, по порядку, в конце её списка', () => {
        expect(
            LLM_GATEWAY_SETTINGS.slice(
                -CALL_CONVERSATION_SETTING_KEYS.length,
            ).map(setting => setting.key),
        ).toEqual([...CALL_CONVERSATION_SETTING_KEYS]);
        expect(
            CALL_CONVERSATION_SETTINGS.every(
                setting => setting.group === 'llm-gateway',
            ),
        ).toBe(true);
    });

    it('пауза для другой карточки: 1…180 минут, по умолчанию 10', () => {
        expect(
            LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN,
        ).toEqual({ min: 1, max: 180, defaultValue: 10 });
        const windowRule = vendorSettingOf(
            'CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN',
        );
        expect(windowRule.defaultValue).toBe('10');
        expect(windowRule.validate!('0')).toBe('Нужно целое число от 1 до 180');
        expect(windowRule.description).toContain(
            'Больше окна склейки записей не действует',
        );
    });

    it('описание группы шлюза упоминает склейку записей', () => {
        expect(VENDOR_SETTING_GROUP_INFO['llm-gateway'].description).toContain(
            'склейка нескольких записей',
        );
    });
});
