import {
    LOCAL_APP_DEFAULT_API_URL,
    LOCAL_APP_PATHS,
} from '@lib/marketplace-core';
import {
    CONNECTION_FLOW_STEPS,
    CONNECTION_FLOW_STEP_TITLES,
    ConnectionFlowStepCode,
    isOptionalFlowStep,
} from '../admin/connection-flow/connection-flow.constants';
import type { LocalAppStepGuide } from './cabinet-guide.types';
import {
    AUTH_MODE_STEP_GUIDE,
    ENTITIES_STEP_GUIDE,
    WIDGETS_STEP_GUIDE,
} from './local-app/app.steps';
import { BITRIX_DOCS } from './local-app/bitrix-docs.const';
import { GUIDE_SHOTS } from './local-app/guide-shots.const';
import {
    CLIENT_STEP_GUIDE,
    EMPLOYEES_STEP_GUIDE,
    OWNER_STEP_GUIDE,
} from './local-app/people.steps';
import {
    APP_KEYS_STEP_GUIDE,
    INSTALL_STEP_GUIDE,
    WEBHOOK_STEP_GUIDE,
} from './local-app/portal.steps';

/**
 * Раздел путеводителя «Локальное приложение: по шагам» — как подключить
 * портал к April. Номера и названия шагов — из мастера
 * (CONNECTION_FLOW_STEPS), поэтому разойтись с ним не могут. На инструкцию
 * к шагу мастер ссылается якорем: `#local-app/webhook`. Живые статусы по
 * конкретному порталу — admin/cabinet/portals/:portalId/connection-flow.
 */

/** Ключ раздела — он же начало якорей его шагов. */
export const LOCAL_APP_SECTION_KEY = 'local-app';

/** Инструкция к каждому шагу мастера: забыть новый шаг не даст тип. */
export const LOCAL_APP_STEP_GUIDES: Record<
    ConnectionFlowStepCode,
    LocalAppStepGuide
> = {
    client: CLIENT_STEP_GUIDE,
    owner: OWNER_STEP_GUIDE,
    webhook: WEBHOOK_STEP_GUIDE,
    app_keys: APP_KEYS_STEP_GUIDE,
    install: INSTALL_STEP_GUIDE,
    employees: EMPLOYEES_STEP_GUIDE,
    widgets: WIDGETS_STEP_GUIDE,
    entities: ENTITIES_STEP_GUIDE,
    auth_mode: AUTH_MODE_STEP_GUIDE,
};

const optionalMark = (code: ConnectionFlowStepCode): string =>
    isOptionalFlowStep(code) ? ' (по желанию)' : '';

/** Сводная таблица: номер, шаг со ссылкой на инструкцию, где и когда готово. */
const stepsTable = (): string =>
    [
        '| № | Шаг | Где | Готово, когда |',
        '|---|---|---|---|',
        ...CONNECTION_FLOW_STEPS.map((code, index) => {
            const { where, done } = LOCAL_APP_STEP_GUIDES[code];
            const title = `[**${CONNECTION_FLOW_STEP_TITLES[code]}**](#${LOCAL_APP_SECTION_KEY}/${code})${optionalMark(code)}`;
            return `| ${index + 1} | ${title} | ${where} | ${done} |`;
        }),
    ].join('\n');

/** Инструкция к шагу: заголовок с якорем, к чему прийти и что делать. */
const stepSection = (code: ConnectionFlowStepCode, index: number): string => {
    const { text, done } = LOCAL_APP_STEP_GUIDES[code];
    return [
        `### ${index + 1}. ${CONNECTION_FLOW_STEP_TITLES[code]}${optionalMark(code)} {#${code}}`,
        `**Готово, когда** ${done}.`,
        text,
    ].join('\n\n');
};

const INTRO = `## Локальное приложение: подключение портала по шагам

Портал подключают за девять шагов. По ним ведёт мастер: [«Подключение»](/connect) → портал. У каждого шага видно, что сейчас на портале и что сделать, а ссылка «Подробная инструкция к шагу» открывает нужное место этой страницы.

**Что понадобится**

- Адрес портала клиента и вход в него под администратором — свой или вместе с администратором клиента.
- Подписка «BitrixGPT + Маркетплейс» на портале: без неё Битрикс24 не даёт создавать вебхуки и приложения. Подробнее — ${BITRIX_DOCS.developers}.
- Email, фамилия и имя владельца кабинета — главного человека со стороны клиента.

${GUIDE_SHOTS.board}`;

const REFERENCE = `### Куда ведут адреса {#addresses}

| Что | Адрес | Где меняется |
|---|---|---|
| Путь обработчика приложения | \`${LOCAL_APP_DEFAULT_API_URL}${LOCAL_APP_PATHS.handler}\`, открывает кабинет \`https://bitrix.april-app.ru/cabinet\` | корневой .env: \`MARKETPLACE_API_PUBLIC_URL\`, \`MARKETPLACE_APP_REDIRECT_URL\` |
| Путь установки | \`${LOCAL_APP_DEFAULT_API_URL}${LOCAL_APP_PATHS.install}\` — страница, которая сама завершает установку | там же |
| Виджет | адрес фронта и метка, например \`https://next.april-app.ru/sales?april_widget=event-sales\` | «Подключение» → «Виджеты приложения» |
| События: удаление и обновление приложения | \`${LOCAL_APP_DEFAULT_API_URL}/api/bitrix-marketplace/event\` | ставятся сами при установке |

### Названия, адреса и места виджетов {#widget-settings}

Они одинаковые для всех порталов и меняются на странице [«Подключение» → «Виджеты приложения»](/connect/widgets). Битрикс24 помнит, с чем виджет поставили, поэтому после любой правки пройдите по порталам:

- сменили **адрес** или **места** — у портала «Обновить виджеты»;
- сменили **название** — «Переустановить виджеты».

Страница виджета должна открываться сразу, без перехода на другой домен: на чужой адрес Битрикс24 не отвечает, и вкладка навсегда остаётся на заставке.

Места выбирают из списка. Для смарт-процесса введите в поиске код, например \`CRM_DYNAMIC_183_DETAIL_TAB\`, где 183 — номер типа. Все места — ${BITRIX_DOCS.placements}.`;

export const LOCAL_APP_GUIDE = [
    INTRO,
    stepsTable(),
    ...CONNECTION_FLOW_STEPS.map(stepSection),
    REFERENCE,
].join('\n\n');
