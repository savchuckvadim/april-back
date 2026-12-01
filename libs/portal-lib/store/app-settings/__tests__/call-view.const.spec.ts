import {
    CALL_VIEW_DEFAULTS,
    CALL_VIEW_MODE_OPTIONS,
    CALL_VIEW_MODES,
    CALL_VIEW_RECOMMENDATIONS,
    CALL_VIEW_RECOMMENDATIONS_OPTIONS,
    CALL_VIEW_SETTING_KEYS,
    isCallViewMode,
    isCallViewRecommendations,
    resolveCallViewSettings,
} from '../lib/call-view.const';
import {
    EnumPortalAppCode,
    getPortalAppDefaults,
    PORTAL_APP_SETTINGS_SCHEMA,
} from '../portal-app-settings.schema';

/**
 * Вид разбора звонка (ключи `call_view_*` kpi-sales): разбор сохранённых
 * значений с дефолтами. Дефолты обязаны давать прежний вид — иначе порталы
 * без настройки (gsr и другие) увидели бы урезанный разбор.
 */
describe('resolveCallViewSettings', () => {
    it('ничего не задано — прежний вид: всё видно, раскладка полная', () => {
        expect(resolveCallViewSettings({})).toEqual({
            mode: 'full',
            hideScores: false,
            hideBase: false,
            hideChecklists: false,
            recommendations: 'all',
            summaryNumber: true,
        });
        expect(resolveCallViewSettings({})).toEqual(CALL_VIEW_DEFAULTS);
    });

    it('дефолты схемы настроек дают тот же прежний вид', () => {
        expect(
            resolveCallViewSettings(
                getPortalAppDefaults(EnumPortalAppCode.kpiSales),
            ),
        ).toEqual(CALL_VIEW_DEFAULTS);
    });

    it('сохранённые значения читаются все', () => {
        expect(
            resolveCallViewSettings({
                callViewMode: 'goal',
                callViewHideScores: true,
                callViewHideBase: true,
                callViewHideChecklists: true,
                callViewRecommendations: 'leaders',
                callViewSummaryNumber: false,
            }),
        ).toEqual({
            mode: 'goal',
            hideScores: true,
            hideBase: true,
            hideChecklists: true,
            recommendations: 'leaders',
            summaryNumber: false,
        });
    });

    it('неизвестный вариант и значение не того типа — значение по умолчанию', () => {
        expect(
            resolveCallViewSettings({
                callViewMode: 'compact',
                callViewHideScores: 'true',
                callViewHideBase: 1,
                callViewHideChecklists: null,
                callViewRecommendations: 'managers',
                callViewSummaryNumber: 'false',
            }),
        ).toEqual(CALL_VIEW_DEFAULTS);
        expect(
            resolveCallViewSettings({
                callViewMode: 'GOAL',
                callViewRecommendations: '',
            }),
        ).toEqual(CALL_VIEW_DEFAULTS);
    });

    it('один заданный ключ не трогает остальные', () => {
        expect(
            resolveCallViewSettings({ callViewRecommendations: 'none' }),
        ).toEqual({ ...CALL_VIEW_DEFAULTS, recommendations: 'none' });
    });

    it('проверки вариантов: только коды из справочника', () => {
        expect(CALL_VIEW_MODES.every(isCallViewMode)).toBe(true);
        expect(isCallViewMode('compact')).toBe(false);
        expect(isCallViewMode(undefined)).toBe(false);
        expect(CALL_VIEW_RECOMMENDATIONS.every(isCallViewRecommendations)).toBe(
            true,
        );
        expect(isCallViewRecommendations('managers')).toBe(false);
    });

    it('ключи схемы, коды и варианты админки совпадают со справочником', () => {
        const kpiSales = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.kpiSales];
        for (const key of Object.values(CALL_VIEW_SETTING_KEYS)) {
            expect(kpiSales[key].code.startsWith('call_view_')).toBe(true);
        }
        expect(CALL_VIEW_MODE_OPTIONS.map(option => option.code)).toEqual([
            ...CALL_VIEW_MODES,
        ]);
        expect(
            CALL_VIEW_RECOMMENDATIONS_OPTIONS.map(option => option.code),
        ).toEqual([...CALL_VIEW_RECOMMENDATIONS]);
        expect(kpiSales.callViewMode.default).toBe(CALL_VIEW_DEFAULTS.mode);
        expect(kpiSales.callViewRecommendations.default).toBe(
            CALL_VIEW_DEFAULTS.recommendations,
        );
    });
});
