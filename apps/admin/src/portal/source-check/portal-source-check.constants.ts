import type { PortalSourceVerdict } from './portal-source-check.types';

/** Сколько расхождений отдаём: полный список неготового портала — тысячи строк. */
export const PORTAL_SOURCE_DIFFERENCES_LIMIT = 200;

export const PORTAL_SOURCE_CHECK_MESSAGES: Record<PortalSourceVerdict, string> =
    {
        ready: 'Карты совпадают, вебхук задан — портал можно переводить на свою сборку.',
        differs:
            'Карты расходятся — сначала разобрать расхождения, потом переводить.',
        no_webhook:
            'В nestKey нет вебхука — своя сборка не заработает, пока его не задать.',
        laravel_failed:
            'Laravel не отдал слепок — сравнивать не с чем. Проживёт ли портал без него, говорит поле ownReady.',
        own_failed:
            'Своя сборка не получилась — портал пока держится на Laravel. Причина в журнале.',
    };
