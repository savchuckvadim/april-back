import { formatGrafanaAlertMessage } from '../grafana-alert-message.util';
import {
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
