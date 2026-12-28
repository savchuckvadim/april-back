import {
    CONNECTION_FLOW_STEPS,
    ConnectionFlowStep,
    ConnectionFlowStepCode,
} from './connection-flow.constants';
import {
    authModeStep,
    entitiesStep,
    widgetsStep,
} from './connection-flow-app.steps';
import {
    clientStep,
    employeesStep,
    ownerStep,
} from './connection-flow-people.steps';
import {
    appKeysStep,
    installStep,
    webhookStep,
} from './connection-flow-portal.steps';
import { ConnectionFlowFacts } from './connection-flow.facts';

/**
 * Все шаги подключения портала по порядку. Одна сборка и для карточки
 * портала, и для доски: состояния в них не могут разойтись.
 */
export function connectionFlowSteps(
    facts: ConnectionFlowFacts,
): ConnectionFlowStep[] {
    const { client } = facts.portal;
    const installActive = facts.install.active;
    const worksThroughApp = installActive && facts.authMode.mode === 'app';
    const steps: Record<ConnectionFlowStepCode, ConnectionFlowStep> = {
        client: clientStep(client),
        owner: ownerStep(client, facts.owner),
        webhook: webhookStep(facts.webhook, worksThroughApp),
        app_keys: appKeysStep(facts.appKeys),
        install: installStep(facts.install, facts.appKeys),
        employees: employeesStep(facts.employees),
        widgets: widgetsStep(facts.widgets, installActive),
        entities: entitiesStep(facts.entities),
        auth_mode: authModeStep(facts.authMode, installActive),
    };
    return CONNECTION_FLOW_STEPS.map(code => steps[code]);
}
