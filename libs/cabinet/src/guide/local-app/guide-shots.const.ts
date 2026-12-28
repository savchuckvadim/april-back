/**
 * Снимки экранов для путеводителя. Сами файлы — во фронте админки
 * (`apps/admin/public/guide/local-app`): поменялся экран — переснять и
 * положить под тем же именем.
 */
const GUIDE_SHOTS_PATH = '/guide/local-app';

const shot = (file: string, caption: string): string =>
    `![${caption}](${GUIDE_SHOTS_PATH}/${file}.webp)`;

export const GUIDE_SHOTS = {
    board: shot('board', 'Доска: на каком шаге каждый портал'),
    newConnection: shot(
        'new-connection',
        'Новое подключение: организация, портал и владелец одной формой',
    ),
    owner: shot('owner', 'Шаг «Владелец кабинета»: письмо, ссылка и связь'),
    webhook: shot(
        'webhook',
        'Шаг «Вебхук портала»: вебхук вставлен и проверен',
    ),
    bitrixForm: shot(
        'bitrix-form',
        'Форма Битрикс24: цифры на снимке — номера строк таблицы',
    ),
    appKeys: shot(
        'app-keys',
        'Шаг «Ключи локального приложения»: сверху — что ввести в Битрикс24, снизу — куда внести ключи',
    ),
    install: shot(
        'install',
        'Шаг «Приложение April установлено»: что сделать и кнопка проверки',
    ),
    employees: shot(
        'employees',
        'Шаг «Сотрудники»: отметить людей и завести их одной кнопкой',
    ),
    widgets: shot(
        'widgets',
        'Шаг «Виджеты на портале»: отметить нужные и нажать кнопку под списком',
    ),
    entities: shot(
        'entities',
        'Шаг «Поля, смарт-процессы и справочники»: раздел портала и отметка',
    ),
    authMode: shot(
        'auth-mode',
        'Шаг «Бэкенд работает через приложение»: проверка готовности перед переводом',
    ),
} as const;
