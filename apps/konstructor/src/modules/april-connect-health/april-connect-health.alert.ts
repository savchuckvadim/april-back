import type {
    AprilConnectHealthReport,
    AprilConnectReadyCheck,
} from '@lib/april-connect';

/** Время проверки для людей: по Москве. */
function moscowTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return `${date.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })} МСК`;
}

function failedCheckLine(check: AprilConnectReadyCheck): string {
    return `  • ${check.name}${check.detail ? `: ${check.detail}` : ''}`;
}

/**
 * Текст тревоги о сбое сервера оплат: что упало (health/ready, проверки,
 * HTTP-код, пояснение), сервер и время. Ключа в отчёте нет, сюда он не
 * попадает.
 */
export function formatAprilConnectHealthAlert(
    report: AprilConnectHealthReport,
): string {
    const lines = [
        'Сервер ссылок на оплату (april-connect): ежедневная проверка не прошла',
        `Сервер: ${report.server ?? 'адрес не прочитан'}`,
        `Время: ${moscowTime(report.checkedAt)}`,
    ];
    if (report.error) {
        lines.push(`Сервер не опрашивался: ${report.error}`);
    } else {
        const { health, ready } = report;
        lines.push(
            health.ok
                ? `/api/health: в порядке (HTTP ${health.httpStatus ?? '—'})`
                : `/api/health: ${health.error ?? 'сбой'}`,
        );
        if (ready.ok) {
            lines.push(
                `/api/ready: в порядке (HTTP ${ready.httpStatus ?? '—'})`,
            );
        } else {
            lines.push(`/api/ready: ${ready.error ?? 'сбой'}`);
            lines.push(
                ...ready.checks.filter(check => !check.ok).map(failedCheckLine),
            );
        }
    }
    lines.push(
        'Пока сбой не устранён, ссылки на оплату счетов могут не создаваться. Повторить проверку можно из админки: настройки приложения, группа сервера оплат.',
    );
    return lines.join('\n');
}
