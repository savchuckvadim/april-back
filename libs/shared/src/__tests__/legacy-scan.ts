import { execFileSync } from 'node:child_process';

/** Строка кода, которая обращается к старому серверу. */
export interface LegacyHit {
    file: string;
    line: number;
    text: string;
}

/**
 * Старые серверы: Laravel, hook, единый NestJS, Python-сервис звонков,
 * AI-помощник, старые фронты. `api.back.april-app.ru` и
 * `log.back.april-app.ru` — нынешние, поэтому перед именем не должно быть
 * точки. Hook жил на самом `april-app.ru`, без приставки; у новых адресов
 * приставка есть всегда, почта на этом домене — не обращение.
 */
const LEGACY_HOST =
    /(?<![\w.-])(?:back|event|helper|front)\.april-app\.ru|(?:garant-app|april-online|april-hook)\.ru|(?<![\w.@-])april-app\.ru/;

/**
 * Клиенты Laravel: адрес спрятан внутри них. `PortalService` берёт карту
 * портала из Laravel — нужен портал по домену, есть PBXService и
 * PortalStoreService.
 */
const LEGACY_CLIENT =
    /@lib\/online\b|\bAPI_ONLINE_[A-Z_]+|\bAPIOnline(?:Admin)?Client\b|\bPortalOuterService\b|\bPortalService\b.*from '@lib\/portal-lib\/portal/;

const COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#)/;

/** Обращение ли это к старому серверу; комментарии не считаются. */
export const isLegacyLine = (text: string): boolean =>
    !COMMENT_LINE.test(text) &&
    (LEGACY_HOST.test(text) || LEGACY_CLIENT.test(text));

/** Грубый отбор для git grep: точный разбор делает isLegacyLine. */
const CANDIDATES = [
    'april-app.ru',
    'garant-app.ru',
    'april-online.ru',
    'april-hook.ru',
    '@lib/online',
    'API_ONLINE_',
    'APIOnline',
    'PortalOuterService',
    'PortalService',
];

/** Документы, файл зависимостей и сам тест обращениями не считаются. */
const SKIPPED = [
    ':!*.md',
    ':!package-lock.json',
    ':!generated/*',
    ':!libs/shared/src/__tests__/legacy-*',
];

/** Все обращения к старым серверам в отслеживаемых и новых файлах. */
export const findLegacyHits = (root: string): LegacyHit[] =>
    execFileSync(
        'git',
        [
            'grep',
            '--untracked',
            '-nIF',
            ...CANDIDATES.flatMap(word => ['-e', word]),
            '--',
            '.',
            ...SKIPPED,
        ],
        { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
        .split(/\r?\n/)
        .flatMap(row => {
            const match = /^(.+?):(\d+):(.*)$/.exec(row);
            if (!match || !isLegacyLine(match[3])) return [];
            return {
                file: match[1],
                line: Number(match[2]),
                text: match[3].trim(),
            };
        });
