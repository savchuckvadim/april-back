import {
    APP_WIDGETS,
    PORTAL_APP_SETTINGS_SCHEMA,
    type AppFeature,
    type AppFeatureSwitch,
    type AppPartCode,
    type AppWidgetCode,
    type PortalAppSettingDescriptor,
    type PortalAppSettingsRecord,
} from '@lib/portal-lib/store/app-settings';
import {
    PORTAL_APP_SETTING_GROUPS,
    resolveAppSettingGroup,
    type PortalAppSettingGroupCode,
} from '@lib/portal-lib/store/app-settings/lib/app-setting-groups';
import type {
    ConnectionFlowFacts,
    EntitiesFacts,
} from '../connection-flow/connection-flow.facts';
import type {
    FeatureRequirement,
    FeatureRequirementStatus,
} from './features.constants';
import { FEATURE_LINKS } from './features.links';

/** Состояние требования и пояснение к нему. */
type RequirementState = readonly [
    status: FeatureRequirementStatus,
    detail: string | null,
];

const ENTITIES_TITLES: Record<AppPartCode, string> = {
    sales: 'Поля и списки отдела продаж',
    service: 'Поля и списки отдела сервиса',
};

const APP_NOT_INSTALLED = 'приложение April не установлено на портале';

/**
 * Что нужно возможности и что из этого у портала стоит: виджеты, затем
 * настройки, затем поля и списки. Считается по тем же фактам, что шаги
 * подключения портала, и по сохранённым настройкам. Чистая функция.
 */
export function featureRequirements(
    feature: AppFeature,
    facts: ConnectionFlowFacts,
    settings: readonly PortalAppSettingsRecord[],
): FeatureRequirement[] {
    return [
        ...feature.widgets.map(code => widgetRequirement(code, facts)),
        ...feature.settingGroups.map(group =>
            settingsRequirement(
                group,
                switchOfGroup(feature, group),
                facts.portal.portalId,
                settings,
            ),
        ),
        ...(feature.needsEntities
            ? [entitiesRequirement(feature.part, facts)]
            : []),
    ];
}

function widgetRequirement(
    code: AppWidgetCode,
    facts: ConnectionFlowFacts,
): FeatureRequirement {
    const name = APP_WIDGETS.find(widget => widget.code === code)?.name ?? code;
    const [status, detail] = widgetState(code, facts);
    return {
        kind: 'widget',
        title: `Виджет «${name}»`,
        status,
        detail,
        link: FEATURE_LINKS.widgets(facts.portal.portalId),
    };
}

function widgetState(
    code: AppWidgetCode,
    { chosenWidgets, install }: ConnectionFlowFacts,
): RequirementState {
    const widget = chosenWidgets.find(item => item.code === code);
    if (!widget) return ['todo', 'не отмечен в списке виджетов портала'];
    if (!install.active) return ['todo', APP_NOT_INSTALLED];
    // Мест в каталоге нет — сравнивать не с чем.
    if (widget.expected === 0) {
        return ['unknown', 'в каталоге виджетов не указаны места встройки'];
    }
    if (widget.standing === widget.expected) return ['ok', null];
    return [
        'todo',
        widget.standing === 0
            ? 'отмечен в списке, но на портале не стоит'
            : `стоит мест встройки: ${widget.standing} из ${widget.expected}`,
    ];
}

function settingsRequirement(
    group: PortalAppSettingGroupCode,
    enabledSetting: AppFeatureSwitch | null,
    portalId: number,
    settings: readonly PortalAppSettingsRecord[],
): FeatureRequirement {
    const [status, detail] = settingsState(enabledSetting, settings);
    return {
        kind: 'settings',
        title: `Настройки: ${PORTAL_APP_SETTING_GROUPS[group].title}`,
        status,
        detail,
        link: FEATURE_LINKS.settings(portalId, group),
    };
}

function settingsState(
    enabledSetting: AppFeatureSwitch | null,
    settings: readonly PortalAppSettingsRecord[],
): RequirementState {
    if (!enabledSetting) {
        return ['unknown', 'состояние смотрите в настройках портала'];
    }
    return isSwitchedOn(enabledSetting, settings)
        ? ['ok', null]
        : ['todo', 'выключено'];
}

/** Главный переключатель возможности, если он лежит в этой группе. */
function switchOfGroup(
    { enabledSetting }: AppFeature,
    group: PortalAppSettingGroupCode,
): AppFeatureSwitch | null {
    return enabledSetting &&
        resolveAppSettingGroup(enabledSetting.app, enabledSetting.code) ===
            group
        ? enabledSetting
        : null;
}

/** Сохранённое на портале значение; не задано — умолчание кода. */
function isSwitchedOn(
    { app, code }: AppFeatureSwitch,
    settings: readonly PortalAppSettingsRecord[],
): boolean {
    const stored = settings.find(row => row.appCode === app)?.settings[code];
    if (typeof stored === 'boolean') return stored;
    const schema = PORTAL_APP_SETTINGS_SCHEMA[app] as Record<
        string,
        PortalAppSettingDescriptor
    >;
    return Object.values(schema).some(
        setting => setting.code === code && setting.default === true,
    );
}

function entitiesRequirement(
    part: AppPartCode,
    facts: ConnectionFlowFacts,
): FeatureRequirement {
    const [status, detail] = entitiesState(facts.entitiesByPart[part]);
    return {
        kind: 'entities',
        title: ENTITIES_TITLES[part],
        status,
        detail,
        link: FEATURE_LINKS.entities(facts.portal.portalId),
    };
}

function entitiesState(entities: EntitiesFacts): RequirementState {
    switch (entities.kind) {
        case 'legacy':
            return entities.marked
                ? ['ok', 'поставлено вручную']
                : ['todo', 'портал заведён вручную, отметки об установке нет'];
        case 'not_installed':
            return ['todo', APP_NOT_INSTALLED];
        case 'blocked':
            return ['todo', 'портал отключён от сервиса April'];
        case 'component':
            // Записи нет — установка этой части не проходила: как и шаг
            // подключения, считаем, что поля ещё не стоят.
            if (entities.status === null) {
                return ['todo', 'в журнале установки записи нет'];
            }
            return entities.status === 'installed'
                ? ['ok', null]
                : ['todo', 'установка не завершена'];
    }
}
