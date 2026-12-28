import { summarySection } from '../../shared/telegram/summary-section.util';

/** Итог пятничной проверки портала. */
export interface DealCheckResult {
    /** У скольких сотрудников нашлись ошибки в сделках. */
    employees: number;
    /** Сколько из них получили свой список. */
    notified: number;
    /** Кому уходит сводка по всем. */
    recipients: readonly string[];
    failed: ReadonlyArray<{ userId: string; error: string }>;
}

const userUrl = (domain: string, id: string): string =>
    `https://${domain}/company/personal/user/${id}/`;

/** Сводка проверки для Telegram. */
export const formatDealCheck = (
    domain: string,
    { employees, notified, recipients, failed }: DealCheckResult,
): string =>
    [
        `📦 Пятничная проверка сервисных сделок: ${domain}`,
        employees
            ? `Ошибки в сделках у сотрудников: ${employees}, список получили: ${notified}`
            : 'Ошибок в сделках нет',
        recipients.length
            ? `Сводка по всем: ${recipients.map(id => userUrl(domain, id)).join(', ')}`
            : 'Получатели сводки не выбраны: настройки портала, «Отдел сервиса»',
        ...summarySection(
            '⚠️ Не доставлено',
            failed.map(
                ({ userId, error }) => `${userUrl(domain, userId)} — ${error}`,
            ),
        ),
    ].join('\n');
