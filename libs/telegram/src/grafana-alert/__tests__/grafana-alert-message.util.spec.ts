import { formatGrafanaAlertMessage } from '../grafana-alert-message.util';
import {
    GRAFANA_ALERT_KIND,
    GRAFANA_ALERT_KIND_LABEL,
    GRAFANA_ALERT_MAX_LISTED,
    GRAFANA_ALERT_STATUS,
} from '../grafana-alert.const';

const firing = (name: string, summary?: string) => ({
    status: GRAFANA_ALERT_STATUS.FIRING,
    labels: { alertname: name },
    annotations: summary ? { summary } : undefined,
});

describe('formatGrafanaAlertMessage', () => {
    it('пишет заголовок и строку на каждую тревогу с пояснением', () => {
        const text = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.FIRING,
            alerts: [
                firing('Битрикс ошибки', 'garant: Битрикс отвечает ошибками'),
            ],
        });
        expect(text).toBe(
            'Grafana: тревога\n🔥 Битрикс ошибки — garant: Битрикс отвечает ошибками',
        );
    });

    it('у прошедшей тревоги — свой заголовок и отметка', () => {
        const text = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.RESOLVED,
            alerts: [
                {
                    status: GRAFANA_ALERT_STATUS.RESOLVED,
                    labels: { alertname: 'Очередь' },
                },
            ],
        });
        expect(text).toBe('Grafana: тревога прошла\n✅ Очередь');
    });

    it('без summary берёт description, без имени — «Тревога»', () => {
        const text = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.FIRING,
            alerts: [
                {
                    status: GRAFANA_ALERT_STATUS.FIRING,
                    labels: {},
                    annotations: { description: 'подробно' },
                },
            ],
        });
        expect(text).toBe('Grafana: тревога\n🔥 Тревога — подробно');
    });

    it('у прошедшей тревоги пишет, сколько она длилась', () => {
        const text = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.RESOLVED,
            alerts: [
                {
                    status: GRAFANA_ALERT_STATUS.RESOLVED,
                    labels: { alertname: 'MySQL — узел вне группы' },
                    annotations: { summary: '10.10.0.1' },
                    startsAt: '2026-12-13T15:00:00Z',
                    endsAt: '2026-12-13T15:00:50Z',
                },
            ],
        });
        expect(text).toBe(
            'Grafana: тревога прошла\n✅ MySQL — узел вне группы — 10.10.0.1 (длилось ~50 с)',
        );
    });

    it('у сработавшей тревоги длительность не пишет (Grafana шлёт endsAt 0001-01-01)', () => {
        const text = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.FIRING,
            alerts: [
                {
                    ...firing('Приложение не готово'),
                    startsAt: '2026-12-13T15:00:00Z',
                    endsAt: '0001-01-01T00:00:00Z',
                },
            ],
        });
        expect(text).toBe('Grafana: тревога\n🔥 Приложение не готово');
    });

    it('событие (kind=event) — отметка ℹ️ и заголовок «событие»', () => {
        const text = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.FIRING,
            alerts: [
                {
                    status: GRAFANA_ALERT_STATUS.FIRING,
                    labels: {
                        alertname: 'MySQL — сменился главный',
                        [GRAFANA_ALERT_KIND_LABEL]: GRAFANA_ALERT_KIND.EVENT,
                    },
                    annotations: { summary: 'главный теперь 10.10.0.2' },
                },
            ],
        });
        expect(text).toBe(
            'Grafana: событие\nℹ️ MySQL — сменился главный — главный теперь 10.10.0.2',
        );
    });

    it('событие вместе с отказом — заголовок «тревога»', () => {
        const text = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.FIRING,
            alerts: [
                {
                    status: GRAFANA_ALERT_STATUS.FIRING,
                    labels: {
                        alertname: 'Смена',
                        [GRAFANA_ALERT_KIND_LABEL]: GRAFANA_ALERT_KIND.EVENT,
                    },
                },
                firing('Отказ'),
            ],
        });
        expect(text).toBe('Grafana: тревога\nℹ️ Смена\n🔥 Отказ');
    });

    it('длинную пачку обрезает и пишет «и ещё N»', () => {
        const alerts = Array.from(
            { length: GRAFANA_ALERT_MAX_LISTED + 3 },
            (_, i) => firing(`A${i}`),
        );
        const lines = formatGrafanaAlertMessage({
            status: GRAFANA_ALERT_STATUS.FIRING,
            alerts,
        }).split('\n');
        expect(lines).toHaveLength(GRAFANA_ALERT_MAX_LISTED + 2);
        expect(lines.at(-1)).toBe('и ещё 3');
    });
});
