import {
    FailedSignal,
    LinkedSignal,
    ServiceSignal,
} from '../types/service-signal.type';

/** Итог запуска по порталу: только то, о чём ещё не писали. */
export interface SignalRun {
    domain: string;
    /** Пробный режим: в Битрикс ничего не записано. */
    dryRun: boolean;
    /** Записаны; в пробном режиме — были бы записаны. */
    written: readonly LinkedSignal[];
    /** Уже есть в истории от старого обработчика (только пробный режим). */
    existing: readonly LinkedSignal[];
    withoutCompany: readonly ServiceSignal[];
    failed: readonly FailedSignal[];
}

/** Пределы подобраны под сообщение Telegram: длиннее 4000 знаков его режет. */
const LINES_LIMIT = 4;
const TITLE_LIMIT = 70;
const ERROR_LIMIT = 100;

const cut = (text: string, limit: number): string =>
    text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

const taskUrl = (domain: string, taskId: number): string =>
    `https://${domain}/company/personal/user/0/tasks/task/view/${taskId}/`;

/** Раздел «заголовок: число» и первые строки; пустой раздел не выводится. */
const section = (header: string, lines: readonly string[]): string[] => {
    if (!lines.length) return [];
    const rest = lines.length - LINES_LIMIT;
    return [
        '',
        `${header}: ${lines.length}`,
        ...lines.slice(0, LINES_LIMIT).map(line => `• ${line}`),
        ...(rest > 0 ? [`…и ещё ${rest}`] : []),
    ];
};

const linksNote = (signal: LinkedSignal): string =>
    [
        signal.importance,
        signal.contactId ? 'контакт найден' : 'контакта нет',
        signal.dealId ? 'сделка найдена' : 'сделки нет',
        ...(signal.linkError ? ['связи в задачу не записаны'] : []),
    ].join(', ');

/** Сводка запуска для Telegram; `null` — писать не о чем. */
export const formatSignalRun = (run: SignalRun): string | null => {
    const { domain, dryRun, written, existing, withoutCompany, failed } = run;
    const linked = [...written, ...existing];
    if (!linked.length && !withoutCompany.length && !failed.length) return null;

    const line = (signal: ServiceSignal, note = ''): string =>
        `${cut(signal.title, TITLE_LIMIT)}${note && ` — ${note}`}\n  ` +
        taskUrl(domain, signal.taskId);
    const newNames = new Map(
        linked
            .filter(signal => signal.isNewName)
            .map(({ name, importance }) => [name, importance]),
    );

    return [
        `📨 Сервисные сигналы: ${domain}`,
        ...(dryRun ? ['Пробный режим: в Битрикс ничего не записано'] : []),
        ...section(
            dryRun ? '✅ Будет записано' : '✅ Записано',
            written.map(signal => line(signal, linksNote(signal))),
        ),
        ...(existing.length
            ? ['', `☑️ Уже записал старый обработчик: ${existing.length}`]
            : []),
        ...(dryRun && linked.length
            ? [
                  '',
                  `Контакт найден у ${linked.filter(s => s.contactId).length}` +
                      ` из ${linked.length}, сделка — у ` +
                      String(linked.filter(s => s.dealId).length),
              ]
            : []),
        ...section(
            '⏭ Без компании, пропущено',
            withoutCompany.map(signal => line(signal)),
        ),
        ...section(
            '❔ Новые виды сигналов, важность по приоритету задачи',
            [...newNames].map(
                ([name, importance]) =>
                    `${cut(name, TITLE_LIMIT)} — ${importance}`,
            ),
        ),
        ...section(
            '⚠️ Не записано, повторим при следующем запуске',
            failed.map(signal => line(signal, cut(signal.error, ERROR_LIMIT))),
        ),
    ].join('\n');
};
