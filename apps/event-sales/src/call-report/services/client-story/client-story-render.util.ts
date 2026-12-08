import {
    CLIENT_STORY_CLASSIFY_EVENTS,
    CLIENT_STORY_DAYS,
    type CallPassportCallReport,
    type CallPassportClientStory,
    type CallPassportShownBefore,
    type CallPassportStoryItem,
} from './client-story.types';

/**
 * Печать контекста работы с клиентом (правило client_story) в задания
 * модели — чистые функции. Паспорт без полей правила (правило выключено,
 * паспорт из кэша до правила) даёт пустой вывод: задания прежние.
 */

/** Заголовок истории прошлых звонков в паспорте без правила. */
const OWN_HISTORY_HEADING =
    '- История прошлых звонков этой сущности (новые первыми):';
/** Заголовок той же истории, собранной по всей связке сделок. */
const FAMILY_HISTORY_HEADING =
    '- Прошлые звонки связки (своя карточка, основная, ХО и презентационная сделки; новые первыми):';

/** Паспорт собран с правилом: есть итог «был ли показ раньше». */
export const hasClientStory = (passport: CallPassportClientStory): boolean =>
    passport.shownBefore !== undefined;

/** Заголовок истории прошлых звонков паспорта. */
export const historyHeadingOf = (passport: CallPassportClientStory): string =>
    hasClientStory(passport) ? FAMILY_HISTORY_HEADING : OWN_HISTORY_HEADING;

/** «Тип» — «действие» (пустые части опускаются); нечего печатать — null. */
function eventPair(
    eventType: string | null,
    action: string | null,
): string | null {
    const parts = [eventType, action]
        .filter((part): part is string => Boolean(part))
        .map(part => `«${part}»`);
    return parts.length ? parts.join(' — ') : null;
}

/** Строка «был ли показ» без маркера; неизвестно — «неизвестно». */
function shownText(shown: CallPassportShownBefore): string {
    if (shown.status === 'yes') {
        return shown.date ? `проводился ${shown.date}` : 'проводился';
    }
    return shown.status === 'no'
        ? 'не проводился (по записям работы с клиентом)'
        : 'неизвестно';
}

/**
 * Строка «Показ системы раньше: …». «Неизвестно» само по себе — не
 * сведение: печатается, только когда о клиенте есть что-то ещё (`others`).
 */
function shownLineOf(
    passport: CallPassportClientStory,
    others: readonly (string | null)[],
): string | null {
    const shown = passport.shownBefore;
    if (!shown) return null;
    if (shown.status === 'unknown' && !others.some(line => line !== null)) {
        return null;
    }
    return `Показ системы раньше: ${shownText(shown)}.`;
}

function reportLine(report: CallPassportCallReport): string | null {
    const pair = eventPair(report.eventType, report.action);
    if (!pair) return null;
    const comment = report.comment
        ? ` Его комментарий (слова менеджера): «${report.comment}».`
        : '';
    return `Менеджер отметил этот разговор в отчёте как: ${pair}.${comment}`;
}

function planLine(report: CallPassportCallReport | undefined): string | null {
    const plan = report?.nextPlan;
    if (!plan) return null;
    const pair = eventPair(plan.eventType, plan.title);
    if (!pair) return null;
    const date = plan.date ? `, ${plan.date}` : '';
    return `После разговора менеджер запланировал: ${pair}${date}.`;
}

function originLine(passport: CallPassportClientStory): string | null {
    const origin = passport.origin;
    if (!origin) return null;
    const date = origin.date ? `, ${origin.date}` : '';
    return `Первое событие по клиенту: «${origin.eventType}»${date}.`;
}

/** «ДД.ММ» из «ДД.ММ.ГГГГ» — короткая дата для классификатора. */
function shortDate(date: string | null): string | null {
    return date ? date.slice(0, 5) : null;
}

/** Событие хронологии коротко: «29.11 «Холодный звонок» — «Запланирован»». */
function shortEvent(item: CallPassportStoryItem): string | null {
    const pair = eventPair(item.eventType, item.action);
    if (!pair) return null;
    const date = shortDate(item.date);
    return date ? `${date} ${pair}` : pair;
}

/**
 * Блок фактов для инструкции классификатора (идёт сразу за блоком
 * классификатора правила). Строки без данных не выводятся; ничего не
 * известно — пустая строка.
 */
export function renderClientStoryClassifyFacts(
    passport: CallPassportClientStory,
): string {
    if (!hasClientStory(passport)) return '';
    const report = passport.callReport;
    const events = (passport.story ?? [])
        .slice(0, CLIENT_STORY_CLASSIFY_EVENTS)
        .map(shortEvent)
        .filter((line): line is string => line !== null);
    const head = [
        report ? reportLine(report) : null,
        planLine(report),
        originLine(passport),
    ];
    const eventsLine = events.length
        ? `Последние события: ${events.join('; ')}.`
        : null;
    const shown = shownLineOf(passport, [...head, eventsLine]);
    const facts = [...head, shown, eventsLine].filter(
        (line): line is string => line !== null,
    );
    if (!facts.length) return '';
    return (
        '\n\nКОНТЕКСТ РАБОТЫ С КЛИЕНТОМ (сведения CRM и слова менеджера):\n- ' +
        facts.join('\n- ')
    );
}

/** Запись хронологии для глубокого разбора: дата, событие, комментарий. */
function storyLine(item: CallPassportStoryItem): string {
    const head = [item.date, eventPair(item.eventType, item.action)]
        .filter(Boolean)
        .join(' ');
    const comment = item.comment ? ` Комментарий: «${item.comment}».` : '';
    return `  • ${head || 'запись без даты и типа'}.${comment}`;
}

/**
 * Разделы паспорта для глубокого разбора: запись менеджера об этом звонке,
 * хронология работы с клиентом и строка «Показ системы раньше». Без правила
 * — пустой список.
 */
export function renderClientStoryPromptLines(
    passport: CallPassportClientStory & { history?: readonly unknown[] },
): string[] {
    if (!hasClientStory(passport)) return [];
    const lines: string[] = [];
    const report = passport.callReport;
    if (report) {
        lines.push(
            '- Запись менеджера об этом звонке (его слова из отчёта в CRM, не расшифровка):',
        );
        const pair = eventPair(report.eventType, report.action) ?? '—';
        const at = report.at ? `, ${report.at}` : '';
        const comment = report.comment
            ? ` Комментарий менеджера: «${report.comment}».`
            : '';
        lines.push(`  • ${pair}${at}.${comment}`);
        const plan = planLine(report);
        if (plan) lines.push(`  • ${plan}`);
    }
    const story = passport.story ?? [];
    if (story.length) {
        lines.push(
            `- Хронология работы с клиентом (записи CRM по связке сделок за ${CLIENT_STORY_DAYS} дней до звонка, новые первыми):`,
        );
        for (const item of story) lines.push(storyLine(item));
        const origin = originLine(passport);
        if (origin) lines.push(`  ${origin}`);
    }
    const shown = shownLineOf(passport, [
        ...lines,
        passport.history?.length ? 'история звонков' : null,
    ]);
    if (shown) lines.push(`- ${shown}`);
    return lines;
}
