import {
    KONSTRUCTOR_ALERT_LEVEL_DEFAULT,
    KONSTRUCTOR_ALERT_LEVEL_OPTIONS,
    KONSTRUCTOR_ALERT_LEVELS,
} from '../lib/konstructor-alert-level.const';
import {
    EnumPortalAppCode,
    getPortalAppDefaults,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '../portal-app-settings.schema';

/**
 * Строгость предупреждений конструктора: имена ключей и коды вариантов читает
 * фронт (entities/app-settings). Дефолт обязан давать прежний вид, иначе
 * порталы без настройки увидели бы красные ошибки и закрытые шаги.
 */
const KEYS = [
    'alertLevelFillingSales',
    'alertLevelFillingService',
    'alertLevelLtSales',
    'alertLevelLtService',
] as const;

describe('строгость предупреждений конструктора', () => {
    it('ничего не задано: предупреждения жёлтым, как было', () => {
        const defaults = getPortalAppDefaults(EnumPortalAppCode.konstructor);
        for (const key of KEYS) {
            expect(defaults[key]).toBe('warnings');
        }
        expect(KONSTRUCTOR_ALERT_LEVEL_DEFAULT).toBe('warnings');
    });

    it('у каждого ключа выбор из трёх вариантов', () => {
        const schema =
            PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.konstructor];
        for (const key of KEYS) {
            expect(schema[key].options).toEqual(
                KONSTRUCTOR_ALERT_LEVEL_OPTIONS,
            );
        }
        expect(KONSTRUCTOR_ALERT_LEVEL_OPTIONS.map(item => item.code)).toEqual([
            ...KONSTRUCTOR_ALERT_LEVELS,
        ]);
    });
});
