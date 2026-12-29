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
    'Создайте в Битрикс24 входящий вебхук от администратора («Разработчикам» → «Готовые сценарии» → «Другое» → «Входящий вебхук»), вставьте его адрес в этом шаге и нажмите «Проверить вебхук».';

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
        `Ничего делать не нужно. Подходят ли ключи, показывает кнопка «Проверить подключение» в шаге «${CONNECTION_FLOW_STEP_TITLES.install}».`,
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

/**
 * Шаг «сделан», только когда видно, что на портале работает приложение
 * С ЭТИМИ ключами. Одной отметки об установке мало: она могла остаться от
 * прежнего приложения (так было на april-dev — «установлено» от июля при
 * ключах от декабря).
 */
export function installStep(
    facts: InstallFacts,
    keys: ConnectionFlowFacts['appKeys'],
): ConnectionFlowStep {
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
    if (!keys.set) {
        return flowStep(
            'install',
            'warn',
            `${installed}, но ключи приложения в админке не внесены — доступ к порталу скоро перестанет обновляться.`,
            `Внесите ключи в шаге «${CONNECTION_FLOW_STEP_TITLES.app_keys}», затем нажмите в этом шаге «Проверить подключение».`,
        );
    }
    const refresh = facts.lastRefresh;
    if (refresh && !refresh.ok) {
        return flowStep(
            'install',
            'warn',
            `${installed}, но последнее обновление токена${refresh.at ? ` ${moscowDateTime(refresh.at)}` : ''} не удалось.`,
            'Проверьте ключи в этом шаге кнопкой «Проверить подключение»; если ключи подходят, откройте приложение April в Битрикс24 — токен обновится.',
        );
    }
    if (keysNewerThanProof(facts, keys.updatedAt)) {
        return flowStep(
            'install',
            'warn',
            `${installed}, а ключи внесены позже${keys.updatedAt ? ` — ${moscowDateTime(keys.updatedAt)}` : ''}. Подходят ли они к приложению на портале, ещё не проверено.`,
            'Нажмите в этом шаге «Проверить подключение». Если приложение с этими ключами в Битрикс24 ещё не установлено, сначала установите его.',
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

/** Ключи сменили после установки и после последнего удачного обновления. */
function keysNewerThanProof(
    facts: InstallFacts,
    keysUpdatedAt: Date | null,
): boolean {
    if (!keysUpdatedAt) return false;
    const refreshedAt = facts.lastRefresh?.ok ? facts.lastRefresh.at : null;
    const provenAt = Math.max(
        facts.installedAt?.getTime() ?? 0,
        refreshedAt?.getTime() ?? 0,
    );
    return keysUpdatedAt.getTime() > provenAt;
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
