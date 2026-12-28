import { COMPONENT_REASON_AWAITING_APPROVAL } from '@lib/marketplace-core';
import {
    CONNECTION_FLOW_STEP_TITLES,
    ConnectionFlowStep,
} from './connection-flow.constants';
import { ConnectionFlowFacts } from './connection-flow.facts';
import { flowStep } from './connection-flow.format';

/**
 * Шаги мастера про то, что работает через установленное приложение, —
 * виджеты, сущности April, режим авторизации бэкенда.
 */

const REFRESH_WIDGETS =
    'Нажмите в этом шаге «Обновить виджеты»; если на портале осталось старое название вкладки — «Переустановить виджеты».';

const INSTALL_FIRST = `Сначала установите приложение April на портал (шаг «${CONNECTION_FLOW_STEP_TITLES.install}»).`;

const REQUESTS_PAGE = 'в разделе «Подключение» → «Заявки»';

export function widgetsStep(
    facts: ConnectionFlowFacts['widgets'],
    installActive: boolean,
): ConnectionFlowStep {
    if (facts.selected === 0) {
        return flowStep(
            'widgets',
            'todo',
            'Виджеты для портала не выбраны.',
            'Отметьте в этом шаге нужные виджеты и нажмите «Сохранить и обновить виджеты». Тот же список — в разделе портала «Настройки приложений» → «Приложение April на портале».',
        );
    }
    if (!installActive) {
        return flowStep(
            'widgets',
            'blocked',
            `Виджетов выбрано: ${facts.selected}, но приложение не установлено — ставить их некуда.`,
            INSTALL_FIRST,
        );
    }
    const installed = new Set(facts.installed);
    const standing = facts.expected.filter(code => installed.has(code)).length;
    const total = facts.expected.length;
    const counts = `Виджетов выбрано: ${facts.selected}, мест встройки стоит: ${standing} из ${total}.`;
    if (standing === total) {
        return flowStep(
            'widgets',
            'done',
            counts,
            'Сменили адрес или места в «Подключение» → «Виджеты приложения» — снова нажмите в этом шаге «Обновить виджеты», сменили название — «Переустановить виджеты».',
        );
    }
    return flowStep(
        'widgets',
        standing === 0 ? 'todo' : 'warn',
        counts,
        REFRESH_WIDGETS,
    );
}

export function entitiesStep(
    facts: ConnectionFlowFacts['entities'],
): ConnectionFlowStep {
    switch (facts.kind) {
        case 'legacy':
            return facts.marked
                ? flowStep(
                      'entities',
                      'done',
                      'Поля, смарт-процессы и справочники установлены — отмечено вручную.',
                      'Если это не так, снимите отметку в этом шаге; недостающее ставят в разделе портала «Поля и сущности».',
                  )
                : flowStep(
                      'entities',
                      'todo',
                      'Портал заведён вручную: установлены ли поля и смарт-процессы, автоматически не проверить.',
                      'Установите их в разделе портала «Поля и сущности», затем отметьте в этом шаге, что всё установлено.',
                  );
        case 'not_installed':
            return flowStep(
                'entities',
                'blocked',
                'Приложение April сейчас не установлено на портале.',
                INSTALL_FIRST,
            );
        case 'blocked':
            return flowStep(
                'entities',
                'blocked',
                'Портал отключён от сервиса April.',
                `Снимите блокировку портала ${REQUESTS_PAGE}.`,
            );
        case 'component':
            return entitiesComponentStep(facts.status, facts.reasonCode);
    }
}

function entitiesComponentStep(
    status: string | null,
    reasonCode: string | null,
): ConnectionFlowStep {
    if (status === 'installed') {
        return flowStep(
            'entities',
            'done',
            'Поля, смарт-процессы и справочники April установлены.',
            'Ничего делать не нужно.',
        );
    }
    if (status === null || reasonCode === COMPONENT_REASON_AWAITING_APPROVAL) {
        return flowStep(
            'entities',
            'blocked',
            'Установка полей и смарт-процессов начнётся после одобрения подключения портала.',
            `Одобрите портал ${REQUESTS_PAGE}.`,
        );
    }
    if (status === 'pending' || status === 'installing') {
        return flowStep(
            'entities',
            'todo',
            'Идёт установка полей, смарт-процессов и справочников.',
            'Обычно это занимает несколько минут — обновите страницу позже.',
        );
    }
    return flowStep(
        'entities',
        'warn',
        'Установка полей и смарт-процессов не завершилась.',
        `Посмотрите ошибку ${REQUESTS_PAGE} и запустите там установку сущностей повторно.`,
    );
}

export function authModeStep(
    facts: ConnectionFlowFacts['authMode'],
    installActive: boolean,
): ConnectionFlowStep {
    if (facts.mode === 'app') {
        return installActive
            ? flowStep(
                  'auth_mode',
                  'done',
                  'Бэкенд работает через приложение April (OAuth).',
                  'Вернуться на вебхук можно в этом шаге кнопкой «Вернуть вебхук».',
              )
            : flowStep(
                  'auth_mode',
                  'warn',
                  'Выбран OAuth, но приложение April не установлено — фоновые задачи не смогут обращаться к Битрикс24.',
                  'Нажмите в этом шаге «Вернуть вебхук» или установите приложение заново.',
              );
    }
    if (facts.mode === 'webhook') {
        return flowStep(
            'auth_mode',
            'todo',
            'Бэкенд работает через вебхук портала.',
            'Когда приложение установлено и ключи проверены, нажмите в этом шаге «Проверить готовность к OAuth», затем «Перевести на OAuth».',
        );
    }
    return installActive
        ? flowStep(
              'auth_mode',
              'done',
              'Режим «авто»: приложение установлено, бэкенд работает через него.',
              'Чтобы закрепить работу через приложение, нажмите в этом шаге «Перевести на OAuth».',
          )
        : flowStep(
              'auth_mode',
              'todo',
              'Режим «авто»: приложение не установлено, бэкенд работает через вебхук.',
              'Установите приложение April — режим «авто» переключится на него сам.',
          );
}
