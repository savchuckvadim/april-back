import {
    APP_FEATURES,
    APP_PARTS,
    type AppFeatureCode,
    type PortalAppSettingsRecord,
} from '@lib/portal-lib/store/app-settings';
import type { ConnectionFlowFacts } from '../connection-flow/connection-flow.facts';
import {
    peopleListMembersOf,
    type PeopleListMembers,
} from '../people/people-list-ids.util';
import { PEOPLE_LISTS } from '../people/people-lists.registry';
import { featureRequirements } from './feature-requirements';
import {
    FEATURE_INSTALL_STUB,
    type FeatureRecipients,
    type FeatureRequirement,
    type FeatureStatus,
    type PortalFeatures,
} from './features.constants';

/**
 * Возможности портала по реестру: что нужно каждой и что уже стоит.
 * Чистая функция от фактов подключения и сохранённых настроек портала.
 */
export function buildPortalFeatures(
    facts: ConnectionFlowFacts,
    settings: readonly PortalAppSettingsRecord[],
): PortalFeatures {
    const members = peopleListMembersOf(settings);
    return {
        parts: APP_PARTS.map(({ code, name }) => ({
            code,
            title: name,
            enabled: facts.enabledParts.includes(code),
        })),
        features: APP_FEATURES.map(feature => {
            const requirements = featureRequirements(feature, facts, settings);
            return {
                code: feature.code,
                part: feature.part,
                title: feature.title,
                description: feature.description,
                composition: feature.composition,
                status: featureStatusOf(requirements),
                requirements,
                recipients: recipientsOf(feature.code, members),
                install: FEATURE_INSTALL_STUB,
            };
        }),
    };
}

/** Состояние возможности; требования, о которых ничего не известно, не в счёт. */
export function featureStatusOf(
    requirements: readonly Pick<FeatureRequirement, 'status'>[],
): FeatureStatus {
    const has = (status: FeatureRequirement['status']): boolean =>
        requirements.some(item => item.status === status);
    if (has('ok')) return has('todo') ? 'partial' : 'ready';
    return has('todo') ? 'off' : 'unknown';
}

/** Рассылки возможности — в порядке реестра списков. */
function recipientsOf(
    feature: AppFeatureCode,
    members: PeopleListMembers,
): FeatureRecipients[] {
    return PEOPLE_LISTS.filter(list => list.feature === feature).map(
        ({ code, title }) => ({
            code,
            title,
            count: members.get(code)?.length ?? 0,
        }),
    );
}
