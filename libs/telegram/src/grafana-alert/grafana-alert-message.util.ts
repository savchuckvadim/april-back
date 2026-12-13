import { formatGrafanaAlertDuration } from './grafana-alert-duration.util';
import {
    GRAFANA_ALERT_KIND,
    GRAFANA_ALERT_KIND_LABEL,
    GRAFANA_ALERT_MAX_LISTED,
    GRAFANA_ALERT_STATUS,
    GrafanaAlertStatus,
} from './grafana-alert.const';

/** Поля тревоги, которые нужны для текста; DTO вебхука им удовлетворяет. */
export interface GrafanaAlertLike {
    status: GrafanaAlertStatus;
    labels: Record<string, string>;
    annotations?: Record<string, string>;
    startsAt?: string;
    endsAt?: string;
}

export interface GrafanaAlertBatchLike {
    status: GrafanaAlertStatus;
    title?: string;
    alerts: GrafanaAlertLike[];
}

const isEvent = (alert: GrafanaAlertLike): boolean =>
    alert.labels[GRAFANA_ALERT_KIND_LABEL] === GRAFANA_ALERT_KIND.EVENT;

const statusMark = (alert: GrafanaAlertLike): string => {
    if (alert.status !== GRAFANA_ALERT_STATUS.FIRING) {
        return '✅';
    }
    return isEvent(alert) ? 'ℹ️' : '🔥';
};

/** У прошедшей тревоги — сколько она длилась. */
const durationTail = (alert: GrafanaAlertLike): string => {
    if (alert.status !== GRAFANA_ALERT_STATUS.RESOLVED) {
        return '';
    }
    const duration = formatGrafanaAlertDuration(alert.startsAt, alert.endsAt);
    return duration ? ` (длилось ${duration})` : '';
};

const formatAlertLine = (alert: GrafanaAlertLike): string => {
    const name = alert.labels.alertname ?? 'Тревога';
    const summary =
        alert.annotations?.summary ?? alert.annotations?.description;
    return `${statusMark(alert)} ${name}${summary ? ` — ${summary}` : ''}${durationTail(alert)}`;
};

const formatHeader = (batch: GrafanaAlertBatchLike): string => {
    if (batch.status !== GRAFANA_ALERT_STATUS.FIRING) {
        return 'Grafana: тревога прошла';
    }
    return batch.alerts.length > 0 && batch.alerts.every(isEvent)
        ? 'Grafana: событие'
        : 'Grafana: тревога';
};

/** Текст сообщения в Telegram по пачке тревог Grafana. */
export const formatGrafanaAlertMessage = (
    batch: GrafanaAlertBatchLike,
): string => {
    const listed = batch.alerts.slice(0, GRAFANA_ALERT_MAX_LISTED);
    const rest = batch.alerts.length - listed.length;
    const lines = [formatHeader(batch), ...listed.map(formatAlertLine)];
    if (rest > 0) {
        lines.push(`и ещё ${rest}`);
    }
    return lines.join('\n');
};
