import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingDescriptor,
} from '../portal-app-settings.schema';
import {
    APP_FEATURE_CODES,
    APP_FEATURES,
    AppFeature,
} from '../lib/app-features.registry';
import {
    PORTAL_APP_SETTING_GROUPS,
    PortalAppSettingGroupCode,
    resolveAppSettingGroup,
} from '../lib/app-setting-groups';
import {
    APP_PART_CODES,
    APP_WIDGET_CODES,
    AppPartCode,
    widgetCodesOfPart,
} from '../lib/app-widgets.registry';

/**
 * Чьи настройки могут относиться к возможностям части. Конструктор — у
 * обеих: страница и настройки у отделов общие.
 */
const APPS_OF_PART: Record<AppPartCode, readonly EnumPortalAppCode[]> = {
    sales: [
        EnumPortalAppCode.sales,
        EnumPortalAppCode.kpiSales,
        EnumPortalAppCode.eventSales,
        EnumPortalAppCode.konstructor,
    ],
    service: [
        EnumPortalAppCode.konstructor,
        EnumPortalAppCode.skap,
        EnumPortalAppCode.eventService,
    ],
};

/** Служебные группы: настраивают портал, а не возможность. */
const NOT_FEATURE_GROUPS: readonly PortalAppSettingGroupCode[] = [
    'portal_product',
    'portal_app',
    'people_parts',
    'portal_bitrix_limits',
    'portal_map',
    'support_monitor',
    'sales_visibility',
    'other',
];

const settingsOf = (app: EnumPortalAppCode): PortalAppSettingDescriptor[] =>
    Object.values(
        PORTAL_APP_SETTINGS_SCHEMA[app] as Record<
            string,
            PortalAppSettingDescriptor
        >,
    );

const groupsOfPart = (part: AppPartCode): Set<PortalAppSettingGroupCode> =>
    new Set(
        APPS_OF_PART[part].flatMap(app =>
            settingsOf(app).map(setting =>
                resolveAppSettingGroup(app, setting.code),
            ),
        ),
    );

const featuresOf = (part: AppPartCode): AppFeature[] =>
    APP_FEATURES.filter(feature => feature.part === part);

describe('реестр возможностей приложения', () => {
    it('коды без повторов, список кодов — по реестру', () => {
        expect(APP_FEATURE_CODES).toEqual(
            APP_FEATURES.map(feature => feature.code),
        );
        expect(new Set(APP_FEATURE_CODES).size).toBe(APP_FEATURES.length);
    });

    it.each(APP_PART_CODES)(
        'часть %s: возможности есть, названия разные',
        part => {
            const titles = featuresOf(part).map(feature => feature.title);
            expect(titles.length).toBeGreaterThan(0);
            expect(new Set(titles).size).toBe(titles.length);
        },
    );

    it('названия и описания — по-русски, без внутренних кодов', () => {
        for (const { title, description } of APP_FEATURES) {
            expect(title).toMatch(/[А-Яа-я]/);
            expect(description).toMatch(/[А-Яа-я]/);
            expect(`${title} ${description}`).not.toMatch(/[a-z]+_[a-z_]+/);
        }
    });

    it.each(APP_PART_CODES)(
        'часть %s: каждый виджет — своей части и ровно у одной возможности',
        part => {
            const used = featuresOf(part).flatMap(feature => feature.widgets);
            expect([...used].sort()).toEqual(
                [...widgetCodesOfPart(part)].sort(),
            );
        },
    );

    it('виджеты обеих частей разобраны целиком', () => {
        const used = APP_FEATURES.flatMap(feature => feature.widgets);
        expect([...used].sort()).toEqual([...APP_WIDGET_CODES].sort());
    });

    it.each(APP_PART_CODES)(
        'часть %s: группа настроек есть у приложений этой части и не повторяется',
        part => {
            const known = groupsOfPart(part);
            const used = featuresOf(part).flatMap(
                feature => feature.settingGroups,
            );
            expect(used.filter(group => !known.has(group))).toEqual([]);
            expect(new Set(used).size).toBe(used.length);
        },
    );

    it('каждая группа настроек — у возможности или в списке служебных', () => {
        const used = new Set(
            APP_FEATURES.flatMap(feature => feature.settingGroups),
        );
        const groups = Object.keys(
            PORTAL_APP_SETTING_GROUPS,
        ) as PortalAppSettingGroupCode[];
        expect(groups.filter(group => !used.has(group)).sort()).toEqual(
            [...NOT_FEATURE_GROUPS].sort(),
        );
    });

    it('переключатель — существующая булева настройка из группы возможности', () => {
        const broken = APP_FEATURES.filter(
            ({ part, settingGroups, enabledSetting }) => {
                if (!enabledSetting) return false;
                const { app, code } = enabledSetting;
                const setting = settingsOf(app).find(
                    item => item.code === code,
                );
                return (
                    setting?.type !== 'boolean' ||
                    !APPS_OF_PART[part].includes(app) ||
                    !settingGroups.includes(resolveAppSettingGroup(app, code))
                );
            },
        );
        expect(broken.map(feature => feature.code)).toEqual([]);
    });

    it('состав известен — значит, поля и списки не нужны', () => {
        const wrong = APP_FEATURES.filter(
            feature => feature.composition === 'known' && feature.needsEntities,
        );
        expect(wrong.map(feature => feature.code)).toEqual([]);
    });
});
