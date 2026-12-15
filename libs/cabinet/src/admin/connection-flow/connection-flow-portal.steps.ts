import { ConnectionFlowStep } from './connection-flow.constants';
import { ConnectionFlowFacts } from './connection-flow.facts';
import { flowStep, moscowDateTime } from './connection-flow.format';

/**
 * Шаги мастера 1–4: то, что делается на портале и в кабинете до работы
 * приложения — вебхук, ключи, установка, организация.
 */

const CONNECTION_PAGE =
    'в блоке «Подключение Битрикс24» (шаг «Ключи локального приложения»)';

export function webhookStep(
    facts: ConnectionFlowFacts['webhook'],
): ConnectionFlowStep {
    if (!facts.set) {
        return flowStep(
            'webhook',
            'todo',
            'Вебхук портала не задан.',
            'Создайте в Битрикс24 входящий вебхук от администратора (Разработчикам → Другое → Входящий вебхук) и внесите его адрес на вкладке портала «Ключи» (поле «Вебхук Битрикс24»).',
        );
    }
    if (!facts.looksLikeWebhook) {
        return flowStep(
            'webhook',
            'warn',
            'Ключ задан, но не похож на адрес входящего вебхука Битрикс24.',
            'Замените его адресом входящего вебхука вида https://портал.bitrix24.ru/rest/1/код/ на вкладке портала «Ключи» (поле «Вебхук Битрикс24»).',
        );
    }
    return flowStep(
        'webhook',
        'done',
        'Вебхук портала задан.',
        'Чтобы убедиться, что Битрикс24 его принимает, нажмите «Проверить вебхук».',
    );
}

export function appKeysStep(
    facts: ConnectionFlowFacts['appKeys'],
): ConnectionFlowStep {
    if (!facts.set) {
        return flowStep(
            'app_keys',
            'todo',
            'Ключи локального приложения не внесены.',
            `Создайте в Битрикс24 локальное приложение по инструкции ${CONNECTION_PAGE}, скопируйте из его карточки код и ключ приложения и внесите их там же.`,
        );
    }
    return flowStep(
        'app_keys',
        'done',
        facts.updatedAt
            ? `Ключи приложения внесены ${moscowDateTime(facts.updatedAt)}.`
            : 'Ключи приложения внесены.',
        `Проверить, что ключи подходят, — кнопка «Проверить подключение» ${CONNECTION_PAGE}.`,
    );
}

export function installStep(
    facts: ConnectionFlowFacts['install'],
): ConnectionFlowStep {
    if (!facts.active) {
        return facts.uninstalledAt
            ? flowStep(
                  'install',
                  'todo',
                  `Приложение April удалено с портала ${moscowDateTime(facts.uninstalledAt)}.`,
                  `Установите локальное приложение в Битрикс24 заново по инструкции ${CONNECTION_PAGE}.`,
              )
            : flowStep(
                  'install',
                  'todo',
                  'Приложение April на портале не установлено.',
                  `Создайте и установите в Битрикс24 локальное приложение по инструкции ${CONNECTION_PAGE}.`,
              );
    }
    const installed = facts.installedAt
        ? `Установлено ${moscowDateTime(facts.installedAt)}`
        : 'Установлено';
    const refresh = facts.lastRefresh;
    if (refresh && !refresh.ok) {
        return flowStep(
            'install',
            'warn',
            `${installed}, но последнее обновление токена${refresh.at ? ` ${moscowDateTime(refresh.at)}` : ''} не удалось.`,
            `Проверьте ключи кнопкой «Проверить подключение» ${CONNECTION_PAGE}; если ключи подходят, откройте приложение April в Битрикс24 — токен обновится.`,
        );
    }
    return flowStep(
        'install',
        'done',
        refresh?.at
            ? `${installed}, токен обновлён ${moscowDateTime(refresh.at)}.`
            : `${installed}, токен ещё не обновлялся.`,
        `Токен обновляется сам; проверить сейчас — кнопка «Проверить подключение» ${CONNECTION_PAGE}.`,
    );
}

export function organizationStep(
    facts: ConnectionFlowFacts['organization'],
): ConnectionFlowStep {
    if (!facts.name) {
        return flowStep(
            'organization',
            'todo',
            'Портал не привязан к организации-клиенту.',
            'Во вкладке «Кабинет» портала выберите организацию клиента или создайте новую.',
        );
    }
    if (!facts.ownerName) {
        return flowStep(
            'organization',
            'warn',
            `Организация «${facts.name}», владелец кабинета не назначен.`,
            'Во вкладке «Кабинет» портала добавьте человека клиента и сделайте его владельцем — он сможет входить в кабинет и вносить ключи сам.',
        );
    }
    return flowStep(
        'organization',
        'done',
        `Организация «${facts.name}», владелец — ${facts.ownerName}.`,
        'Ничего делать не нужно; участников и владельца меняют во вкладке «Кабинет» портала.',
    );
}
