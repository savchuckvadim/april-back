import {
    CONNECTION_FLOW_STEP_TITLES,
    ConnectionClient,
    ConnectionFlowStep,
} from './connection-flow.constants';
import { ConnectionFlowFacts, OwnerFacts } from './connection-flow.facts';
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
    owner: OwnerFacts | null,
): ConnectionFlowStep {
    if (!client) {
        return flowStep(
            'owner',
            'blocked',
            'Портал не привязан к организации-клиенту — назначить владельца пока нельзя.',
            `Сначала выберите или создайте организацию клиента (шаг «${CONNECTION_FLOW_STEP_TITLES.client}»).`,
        );
    }
    if (!owner) {
        return flowStep(
            'owner',
            'todo',
            'Владелец кабинета не назначен.',
            'Заведите в этом шаге владельца — человека клиента: он сможет входить в кабинет и вносить ключи сам.',
        );
    }
    if (!owner.emailVerified) return unverifiedOwnerStep(owner);
    return flowStep(
        'owner',
        'done',
        `Владелец кабинета — ${owner.name}.`,
        owner.linked
            ? 'Ничего делать не нужно; передать права другому человеку можно в этом шаге.'
            : 'Владелец не связан с пользователем Битрикс24 — приложение April на портале его не узнает. Выбрать сотрудника можно в этом шаге.',
    );
}

/** Почта не подтверждена: дело за человеком, остальные шаги его не ждут. */
function unverifiedOwnerStep(owner: OwnerFacts): ConnectionFlowStep {
    const email = owner.email ? ` ${owner.email}` : '';
    const byPerson = owner.hasPassword
        ? 'Человек подтвердит почту, когда откроет ссылку из письма и нажмёт «Подтвердить».'
        : 'Человек подтвердит почту, когда откроет ссылку из письма и задаст пароль.';
    return {
        ...flowStep(
            'owner',
            'warn',
            `Владелец кабинета — ${owner.name}, почта${email} не подтверждена.`,
            `${byPerson} Отправить ссылку ещё раз или скопировать её можно в этом шаге. Остальные шаги это не задерживает.`,
        ),
        waiting: true,
    };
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
            'Шаг необязательный. Откройте раздел портала «Сотрудники»: отметьте тех, кому нужен доступ к кабинету, и заведите их сразу из списка Битрикс24.',
        );
    }
    if (facts.unlinked > 0) {
        return flowStep(
            'employees',
            'warn',
            `Участников кабинета: ${facts.total}, без связи с пользователем Битрикс24: ${facts.unlinked}.`,
            'Шаг необязательный. Без связи приложение April на портале не узнает человека. Связать уже заведённого с пользователем Битрикс24 — в разделе портала «Сотрудники».',
        );
    }
    return flowStep(
        'employees',
        'done',
        `Участников кабинета: ${facts.total}, все связаны с пользователями Битрикс24.`,
        'Шаг необязательный. Завести ещё людей, сменить роль, настроить рассылки и Telegram — в разделе портала «Сотрудники».',
    );
}
