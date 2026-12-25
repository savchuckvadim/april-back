import {
    CONNECTION_FLOW_STEP_TITLES,
    ConnectionClient,
    ConnectionFlowStep,
} from './connection-flow.constants';
import { ConnectionFlowFacts } from './connection-flow.facts';
import { flowStep } from './connection-flow.format';

/**
 * Шаги мастера про людей клиента: чей портал, кто владелец кабинета и
 * заведены ли сотрудники.
 */

export function clientStep(
    client: ConnectionClient | null,
): ConnectionFlowStep {
    if (!client) {
        return flowStep(
            'client',
            'todo',
            'Портал не привязан к организации-клиенту.',
            'Выберите в этом шаге организацию клиента или создайте новую.',
        );
    }
    return flowStep(
        'client',
        'done',
        `Портал привязан к организации «${client.name}».`,
        'Ничего делать не нужно; поменять организацию можно в этом шаге.',
    );
}

export function ownerStep(
    client: ConnectionClient | null,
    ownerName: string | null,
): ConnectionFlowStep {
    if (!client) {
        return flowStep(
            'owner',
            'blocked',
            'Портал не привязан к организации-клиенту — назначить владельца пока нельзя.',
            `Сначала выберите или создайте организацию клиента (шаг «${CONNECTION_FLOW_STEP_TITLES.client}»).`,
        );
    }
    if (!ownerName) {
        return flowStep(
            'owner',
            'todo',
            'Владелец кабинета не назначен.',
            'Добавьте в этом шаге человека клиента и сделайте его владельцем — он сможет входить в кабинет и вносить ключи сам.',
        );
    }
    return flowStep(
        'owner',
        'done',
        `Владелец кабинета — ${ownerName}.`,
        'Ничего делать не нужно; передать права другому человеку можно в этом шаге.',
    );
}

export function employeesStep(
    facts: ConnectionFlowFacts['employees'],
): ConnectionFlowStep {
    if (!facts.besidesOwner) {
        return flowStep(
            'employees',
            'todo',
            facts.total > 0
                ? 'Сотрудники не заведены: в кабинете только владелец.'
                : 'Сотрудники не заведены.',
            'Шаг необязательный. Добавьте в этом шаге сотрудников, которым нужен доступ к кабинету, и сразу выберите каждого из списка пользователей Битрикс24.',
        );
    }
    if (facts.unlinked > 0) {
        return flowStep(
            'employees',
            'warn',
            `Участников кабинета: ${facts.total}, без связи с пользователем Битрикс24: ${facts.unlinked}.`,
            'Шаг необязательный. Без связи приложение April на портале не узнает человека. Новых участников сразу выбирайте из списка пользователей Битрикс24; связать уже заведённого пока нельзя — это появится на вкладке портала «Сотрудники».',
        );
    }
    return flowStep(
        'employees',
        'done',
        `Участников кабинета: ${facts.total}, все связаны с пользователями Битрикс24.`,
        'Шаг необязательный. Добавить или убрать сотрудников можно в этом шаге.',
    );
}
