/** Статусы тревоги в вебхуке Grafana Alerting. */
export const GRAFANA_ALERT_STATUS = {
    FIRING: 'firing',
    RESOLVED: 'resolved',
} as const;

export type GrafanaAlertStatus =
    (typeof GRAFANA_ALERT_STATUS)[keyof typeof GRAFANA_ALERT_STATUS];

export const GRAFANA_ALERT_STATUSES: readonly GrafanaAlertStatus[] =
    Object.values(GRAFANA_ALERT_STATUS);

/** Переменная окружения с общим секретом вебхука (корневой .env: его читают и Grafana, и admin). */
export const GRAFANA_ALERT_WEBHOOK_TOKEN_ENV = 'GRAFANA_ALERT_WEBHOOK_TOKEN';

/** Сколько тревог из одной пачки показываем в сообщении; остальные — строкой «и ещё N». */
export const GRAFANA_ALERT_MAX_LISTED = 10;
