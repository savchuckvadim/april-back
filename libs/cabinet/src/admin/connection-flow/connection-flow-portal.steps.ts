import {
    isMarketplaceInstallErrorStep,
    MarketplaceInstallErrorStep,
} from '@lib/marketplace-core';
import {
    CONNECTION_FLOW_STEP_TITLES,
    ConnectionFlowStep,
} from './connection-flow.constants';
import { ConnectionFlowFacts, InstallFacts } from './connection-flow.facts';
import { flowStep, moscowDateTime } from './connection-flow.format';

/**
 * Шаги мастера про связь с порталом: вебхук, ключи локального приложения и
 * сама установка приложения.
 */

const ADD_WEBHOOK =
    'Создайте в Битрикс24 входящий вебхук от администратора (Разработчикам → Другое → Входящий вебхук), вставьте его адрес в этом шаге и нажмите «Проверить вебхук».';

/**
 * @param worksThroughApp бэкенд переведён на приложение, и оно установлено —
 * вебхук нужен уже не для работы, а только для событий CRM и открытых линий
 */
export function webhookStep(
    facts: ConnectionFlowFacts['webhook'],
    worksThroughApp: boolean,
): ConnectionFlowStep {
    if (!facts.set) {
        return worksThroughApp
            ? flowStep(
                  'webhook',
                  'warn',
                  'Бэкенд работает через приложение, но вебхук не задан: события CRM и открытые линии без него не работают.',
                  ADD_WEBHOOK,
              )
            : flowStep(
                  'webhook',
                  'todo',
                  'Вебхук портала не задан.',
                  ADD_WEBHOOK,
              );
    }
    if (!facts.looksLikeWebhook) {
        return flowStep(
            'webhook',
            'warn',
            'Ключ задан, но не похож на адрес входящего вебхука Битрикс24.',
            'Вставьте в этом шаге адрес входящего вебхука вида https://портал.bitrix24.ru/rest/1/код/ и нажмите «Проверить вебхук».',
        );
    }
    return flowStep(
        'webhook',
        'done',
        'Вебхук портала задан.',
        'Чтобы убедиться, что Битрикс24 его принимает, нажмите в этом шаге «Проверить вебхук».',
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
            'Создайте в Битрикс24 локальное приложение по инструкции в этом шаге, скопируйте из его карточки код и ключ приложения и внесите их здесь же.',
        );
    }
    return flowStep(
        'app_keys',
        'done',
        facts.updatedAt
            ? `Ключи приложения внесены ${moscowDateTime(facts.updatedAt)}.`
            : 'Ключи приложения внесены.',
        'Проверить, что ключи подходят, — кнопка «Проверить подключение» в этом шаге.',
    );
}

/** Этап, на котором остановилась установка, — словами для человека. */
const FAILED_STAGE: Record<MarketplaceInstallErrorStep, string> = {
    tokens: 'сохранение доступа к порталу',
    events: 'подписка на события Битрикс24',
    smart_scenarios: 'подготовка умных сценариев',
    finish: 'завершение установки',
    provisioning: 'установка полей, смарт-процессов и справочников',
};

const INSTALL_BY_GUIDE = `по инструкции из шага «${CONNECTION_FLOW_STEP_TITLES.app_keys}», затем нажмите в этом шаге «Проверить подключение».`;

export function installStep(facts: InstallFacts): ConnectionFlowStep {
    if (!facts.active) {
        return facts.uninstalledAt
            ? flowStep(
                  'install',
                  'todo',
                  `Приложение April удалено с портала ${moscowDateTime(facts.uninstalledAt)}.`,
                  `Установите локальное приложение в Битрикс24 заново ${INSTALL_BY_GUIDE}`,
              )
            : flowStep(
                  'install',
                  'todo',
                  'Приложение April на портале не установлено.',
                  `Установите в Битрикс24 локальное приложение ${INSTALL_BY_GUIDE}`,
              );
    }
    if (facts.failure) return failedInstallStep(facts.failure.step);
    const installed = facts.installedAt
        ? `Установлено ${moscowDateTime(facts.installedAt)}`
        : 'Установлено';
    const refresh = facts.lastRefresh;
    if (refresh && !refresh.ok) {
        return flowStep(
            'install',
            'warn',
            `${installed}, но последнее обновление токена${refresh.at ? ` ${moscowDateTime(refresh.at)}` : ''} не удалось.`,
            'Проверьте ключи в этом шаге кнопкой «Проверить подключение»; если ключи подходят, откройте приложение April в Битрикс24 — токен обновится.',
        );
    }
    return flowStep(
        'install',
        'done',
        refresh?.at
            ? `${installed}, токен обновлён ${moscowDateTime(refresh.at)}.`
            : `${installed}, токен ещё не обновлялся.`,
        'Токен обновляется сам; проверить сейчас — кнопка «Проверить подключение» в этом шаге.',
    );
}

/** Технический текст ошибки остаётся в журнале — здесь только этап. */
function failedInstallStep(step: string | null): ConnectionFlowStep {
    return flowStep(
        'install',
        'warn',
        isMarketplaceInstallErrorStep(step)
            ? `Установка приложения April остановилась с ошибкой, этап — ${FAILED_STAGE[step]}.`
            : 'Установка приложения April остановилась с ошибкой.',
        'Откройте приложение April в Битрикс24 ещё раз; если ошибка повторится, посмотрите подробности в разделе «Подключение» → «Установки».',
    );
}
