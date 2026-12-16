import { ConnectionFlowStep } from './connection-flow.constants';
import { ConnectionFlowFacts } from './connection-flow.facts';
import { flowStep } from './connection-flow.format';

/**
 * Шаги мастера 5–7: то, что работает через установленное приложение —
 * виджеты, сущности April, режим авторизации бэкенда.
 */

const REFRESH_WIDGETS =
    'Во вкладке «Кабинет» портала нажмите «Обновить виджеты»; если на портале осталось старое название вкладки — «Переустановить виджеты».';

const INSTALL_FIRST =
    'Сначала установите приложение April на портал (шаг «Приложение April установлено на портале»).';

const AUTH_MODE_PAGE = 'кнопкой «Вернуть вебхук» на последнем шаге';

export function widgetsStep(
    facts: ConnectionFlowFacts['widgets'],
    installActive: boolean,
): ConnectionFlowStep {
    if (facts.selected === 0) {
        return flowStep(
            'widgets',
            'todo',
            'Виджеты для портала не выбраны.',
            'Во вкладке портала «Settings» → «Приложение April на портале» отметьте нужные виджеты, затем нажмите «Обновить виджеты».',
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
            'Сменили места или название в настройках приложения — снова нажмите «Обновить виджеты» во вкладке «Кабинет» портала.',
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
            return flowStep(
                'entities',
                'warn',
                'Поля и смарт-процессы на этом портале ставились старым способом — по установке приложения их не проверить.',
                'Проверьте поля и смарт-процессы портала в разделах портала в админке.',
            );
        case 'uninstalled':
            return flowStep(
                'entities',
                'blocked',
                'Приложение April удалено с портала.',
                INSTALL_FIRST,
            );
        case 'blocked':
            return flowStep(
                'entities',
                'blocked',
                'Портал отключён от сервиса April.',
                'Снимите блокировку портала в разделе «Marketplace» (модерация порталов).',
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
    if (status === null || reasonCode === 'awaiting_approval') {
        return flowStep(
            'entities',
            'blocked',
            'Установка полей и смарт-процессов начнётся после одобрения подключения портала.',
            'Одобрите портал в разделе «Marketplace» (модерация порталов).',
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
        'Посмотрите ошибку в компонентах установки портала и запустите установку сущностей повторно.',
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
                  `Откат — ${AUTH_MODE_PAGE}.`,
              )
            : flowStep(
                  'auth_mode',
                  'warn',
                  'Выбран OAuth, но приложение April не установлено — фоновые задачи не смогут обращаться к Битрикс24.',
                  `Верните вебхук ${AUTH_MODE_PAGE} или установите приложение заново.`,
              );
    }
    if (facts.mode === 'webhook') {
        return flowStep(
            'auth_mode',
            'todo',
            'Бэкенд работает через вебхук портала.',
            `Когда приложение установлено и ключи проверены, нажмите «Проверить готовность к OAuth», затем «Перевести на OAuth».`,
        );
    }
    return installActive
        ? flowStep(
              'auth_mode',
              'done',
              'Режим «авто»: приложение установлено, бэкенд работает через него.',
              `Чтобы закрепить работу через приложение, нажмите «Перевести на OAuth».`,
          )
        : flowStep(
              'auth_mode',
              'todo',
              'Режим «авто»: приложение не установлено, бэкенд работает через вебхук.',
              'Установите приложение April — режим «авто» переключится на него сам.',
          );
}
