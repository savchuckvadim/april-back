import {
    type AppFeatureCode,
    EnumPortalAppCode,
    type PortalAppSettingsRecord,
} from '@lib/portal-lib/store/app-settings';
import {
    type ConnectionFlowSources,
    toConnectionFlowFacts,
} from '../../connection-flow/connection-flow-facts.builder';
import type { ConnectionFlowFacts } from '../../connection-flow/connection-flow.facts';
import { widgetCatalog } from '../../connection-flow/__tests__/connection-flow.fixture';
import type {
    FeatureRequirement,
    FeatureRequirementKind,
    FeatureView,
    PortalFeatures,
} from '../features.constants';

/** Сохранённые строки настроек портала: приложение → коды и значения. */
export const settingRows = (
    stored: Partial<Record<EnumPortalAppCode, Record<string, unknown>>>,
): PortalAppSettingsRecord[] =>
    Object.values(EnumPortalAppCode).flatMap(appCode => {
        const settings = stored[appCode];
        return settings
            ? [
                  {
                      portalId: 12,
                      domain: 'company.bitrix24.ru',
                      appCode,
                      settings,
                      updatedAt: null,
                  },
              ]
            : [];
    });

export const factsOf = async (
    sources: ConnectionFlowSources,
): Promise<ConnectionFlowFacts> =>
    toConnectionFlowFacts(sources, await widgetCatalog().catalog());

export function featureOf(
    { features }: PortalFeatures,
    code: AppFeatureCode,
): FeatureView {
    const feature = features.find(item => item.code === code);
    if (!feature) throw new Error(`Нет возможности ${code}`);
    return feature;
}

export const requirementsOf = (
    portal: PortalFeatures,
    code: AppFeatureCode,
    kind: FeatureRequirementKind,
): FeatureRequirement[] =>
    featureOf(portal, code).requirements.filter(item => item.kind === kind);
