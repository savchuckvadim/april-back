/**
 * Документация Битрикс24, на которую ссылается путеводитель. Адреса — в
 * одном месте: статьи иногда переезжают, и искать их по текстам не нужно.
 */

const API_DOCS = 'https://apidocs.bitrix24.ru';
const HELPDESK = 'https://helpdesk.bitrix24.ru/open';

const doc = (title: string, url: string): string => `[${title}](${url})`;

/** Ссылки markdown: название — как у самой статьи. */
export const BITRIX_DOCS = {
    /** Где создают вебхуки и приложения, кому это можно и какая подписка нужна. */
    developers: doc(
        'Разработчикам: как создать вебхуки и приложения',
        `${HELPDESK}/20886106/`,
    ),
    webhooks: doc(
        'Входящие и исходящие вебхуки',
        `${API_DOCS}/local-integrations/local-webhooks.html`,
    ),
    localApps: doc(
        'Локальные приложения: как выбрать сценарий',
        `${API_DOCS}/settings/app-installation/local-apps/index.html`,
    ),
    serverApp: doc(
        'Серверное локальное приложение с пользовательским интерфейсом',
        `${API_DOCS}/local-integrations/serverside-local-app-with-ui.html`,
    ),
    installWizard: doc(
        'Мастер установки локального приложения',
        `${API_DOCS}/settings/app-installation/local-apps/installation-master.html`,
    ),
    installFinish: doc(
        'Завершение установки приложений',
        `${API_DOCS}/settings/app-installation/installation-finish.html`,
    ),
    scopes: doc(
        'Доступные скоупы Битрикс24',
        `${API_DOCS}/api-reference/scopes/permissions.html`,
    ),
    widgets: doc(
        'Механизм встраивания виджетов',
        `${API_DOCS}/api-reference/widgets/index.html`,
    ),
    placements: doc(
        'Каталог точек встраивания',
        `${API_DOCS}/api-reference/widgets/placements.html`,
    ),
    smartProcesses: doc(
        'Смарт-процессы: обзор методов и событий',
        `${API_DOCS}/api-reference/crm/universal/user-defined-object-types/index.html`,
    ),
    oauth: doc(
        'Полный протокол авторизации OAuth 2.0',
        `${API_DOCS}/settings/oauth/index.html`,
    ),
} as const;

/** Строка «Документация Битрикс24» в конце инструкции к шагу. */
export const docsLine = (...links: readonly string[]): string =>
    `**Документация Битрикс24:** ${links.join(' · ')}`;
