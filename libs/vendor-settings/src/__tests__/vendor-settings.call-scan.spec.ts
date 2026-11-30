import {
    CALL_SCAN_CLIENT_CARD_MODE_DEFAULT,
    CALL_SCAN_SETTING_KEYS,
    CALL_SCAN_SETTLE_MINUTES_RULE,
    CALL_SCAN_SILENCE_ALERT_HOURS_RULE,
} from '../vendor-settings.call-scan';
import {
    VENDOR_SETTING_GROUP_INFO,
    VENDOR_SETTING_KEYS,
    vendorSettingOf,
} from '../vendor-settings.registry';
import { integerSettingValue } from '../vendor-settings.validators';

/**
 * Настройки сканера звонков (28–30.11.2026): «брать все звонки сотрудников
 * отдела продаж» (ключ CALL_SCAN_CLIENT_CARD_MODE) и «выдержка после конца
 * звонка». Общие проверки реестра (текст,
 * пример, группа) — в vendor-settings.registry.spec.ts: они обходят весь
 * реестр, новые ключи попадают в них сами.
 */
describe('реестр: настройки сканера звонков', () => {
    it('три настройки — в группе «Разборы звонков», не секреты, все ключи в реестре', () => {
        expect([...CALL_SCAN_SETTING_KEYS]).toEqual([
            'CALL_SCAN_CLIENT_CARD_MODE',
            'CALL_SCAN_SETTLE_MINUTES',
            'CALL_SCAN_SILENCE_ALERT_HOURS',
        ]);
        for (const key of CALL_SCAN_SETTING_KEYS) {
            expect(VENDOR_SETTING_KEYS).toContain(key);
            expect(vendorSettingOf(key).group).toBe('llm-gateway');
            expect(vendorSettingOf(key).secret).toBe(false);
            expect(VENDOR_SETTING_GROUP_INFO['llm-gateway']).toBeDefined();
        }
        expect(VENDOR_SETTING_GROUP_INFO['llm-gateway'].title).toContain(
            'Разборы звонков',
        );
    });

    it('«все звонки сотрудников»: по умолчанию выключено, название и описание — по заданию', () => {
        const item = vendorSettingOf('CALL_SCAN_CLIENT_CARD_MODE');
        expect(CALL_SCAN_CLIENT_CARD_MODE_DEFAULT).toBe('off');
        expect(item.defaultValue).toBe('off');
        expect(item.example).toBe('off');
        expect(item.label).toBe(
            'Звонки: брать все звонки сотрудников отдела продаж',
        );
        expect(item.description).toBe(
            'Звонок сотрудника из списка берётся в разбор, к чему бы ни было привязано его дело: к сделке, лиду, контакту, компании или карточке смарт-процесса. Выключено — берутся только звонки из сделки и лида.',
        );
    });

    it('проверка в админке: режим — off или on', () => {
        const mode = vendorSettingOf('CALL_SCAN_CLIENT_CARD_MODE').validate!;
        expect(mode('on')).toBeNull();
        expect(mode('off')).toBeNull();
        expect(mode('включено')).toBe('Допустимо: off или on');
    });

    it('выдержка: 0–60 минут, по умолчанию 10, название и описание — по заданию', () => {
        const item = vendorSettingOf('CALL_SCAN_SETTLE_MINUTES');
        expect(CALL_SCAN_SETTLE_MINUTES_RULE).toEqual({
            min: 0,
            max: 60,
            defaultValue: 10,
        });
        expect(item.defaultValue).toBe('10');
        expect(item.example).toBe('10');
        expect(item.label).toBe(
            'Звонки: сколько минут ждать после конца звонка',
        );
        expect(item.description).toBe(
            'Звонок берётся в распознавание не раньше, чем через столько минут после его окончания: в первые минуты портал отдаёт вместо записи заглушку. 0 — брать сразу.',
        );
    });

    it('проверка в админке: целое число от 0 до 60', () => {
        const minutes = vendorSettingOf('CALL_SCAN_SETTLE_MINUTES').validate!;
        expect(minutes('0')).toBeNull();
        expect(minutes('10')).toBeNull();
        expect(minutes('60')).toBeNull();
        expect(minutes('61')).toBe('Нужно целое число от 0 до 60');
        expect(minutes('-1')).toBe('Нужно целое число от 0 до 60');
        expect(minutes('десять')).toBe('Нужно целое число от 0 до 60');
    });

    it('тревога «звонков нет»: 0–24 рабочих часа, по умолчанию 4, название — по заданию', () => {
        const item = vendorSettingOf('CALL_SCAN_SILENCE_ALERT_HOURS');
        expect(CALL_SCAN_SILENCE_ALERT_HOURS_RULE).toEqual({
            min: 0,
            max: 24,
            defaultValue: 4,
        });
        expect(item.defaultValue).toBe('4');
        expect(item.label).toBe(
            'Звонки: тревога, если столько часов нет новых звонков',
        );
        const hours = item.validate!;
        expect(hours('0')).toBeNull();
        expect(hours('24')).toBeNull();
        expect(hours('25')).toBe('Нужно целое число от 0 до 24');
        expect(hours('четыре')).toBe('Нужно целое число от 0 до 24');
    });

    it('чтение числа: мусор — по умолчанию, вне диапазона — ближайшая граница, 0 остаётся нулём', () => {
        const read = (raw: string | null) =>
            integerSettingValue(raw, CALL_SCAN_SETTLE_MINUTES_RULE);
        expect(read(null)).toBe(10);
        expect(read('abc')).toBe(10);
        expect(read('0')).toBe(0);
        expect(read('25')).toBe(25);
        expect(read('600')).toBe(60);
    });
});
