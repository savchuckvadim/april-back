import {
    GRAFANA_ALERT_MAX_LISTED,
    GRAFANA_ALERT_STATUS,
    GrafanaAlertStatus,
} from './grafana-alert.const';

/** Поля тревоги, которые нужны для текста; DTO вебхука им удовлетворяет. */
export interface GrafanaAlertLike {
    status: GrafanaAlertStatus;
    labels: Record<string, string>;
    annotations?: Record<string, string>;
}

export interface GrafanaAlertBatchLike {
    status: GrafanaAlertStatus;
    title?: string;
    alerts: GrafanaAlertLike[];
}

const statusMark = (status: GrafanaAlertStatus): string =>
    status === GRAFANA_ALERT_STATUS.FIRING ? '🔥' : '✅';

const formatAlertLine = (alert: GrafanaAlertLike): string => {
    const name = alert.labels.alertname ?? 'Тревога';
    const summary =
        alert.annotations?.summary ?? alert.annotations?.description;
    return `${statusMark(alert.status)} ${name}${summary ? ` — ${summary}` : ''}`;
};

/** Текст сообщения в Telegram по пачке тревог Grafana. */
export const formatGrafanaAlertMessage = (
    batch: GrafanaAlertBatchLike,
): string => {
    const header =
        batch.status === GRAFANA_ALERT_STATUS.FIRING
            ? 'Grafana: тревога'
            : 'Grafana: тревога прошла';
    const listed = batch.alerts.slice(0, GRAFANA_ALERT_MAX_LISTED);
    const rest = batch.alerts.length - listed.length;
    const lines = [header, ...listed.map(formatAlertLine)];
    if (rest > 0) {
        lines.push(`и ещё ${rest}`);
    }
    return lines.join('\n');
};
