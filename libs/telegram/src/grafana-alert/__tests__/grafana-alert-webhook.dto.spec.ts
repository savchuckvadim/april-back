import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { GrafanaAlertWebhookDto } from '../dto/grafana-alert-webhook.dto';

const pipe = createGlobalValidationPipe();
const validate = (body: object) =>
    pipe.transform(body, { type: 'body', metatype: GrafanaAlertWebhookDto });

/** Сокращённое настоящее тело вебхука Grafana 11 (лишние поля срезаются). */
const grafanaBody = {
    receiver: 'Телеграм April',
    status: 'firing',
    orgId: 1,
    title: '[FIRING:1] Битрикс ошибки',
    groupLabels: { alertname: 'Битрикс ошибки' },
    alerts: [
        {
            status: 'firing',
            labels: { alertname: 'Битрикс ошибки', domain: 'garant' },
            annotations: { summary: 'garant: ошибки' },
            startsAt: '2026-12-08T08:10:00Z',
            fingerprint: 'abc',
        },
    ],
};

describe('GrafanaAlertWebhookDto', () => {
    it('принимает тело Grafana и сохраняет метки тревоги', async () => {
        const dto = (await validate(grafanaBody)) as GrafanaAlertWebhookDto;
        expect(dto.alerts[0].labels.domain).toBe('garant');
        expect(dto.alerts[0].annotations?.summary).toBe('garant: ошибки');
        expect(Array.isArray(dto.alerts[0].labels)).toBe(false);
    });

    it('отклоняет неизвестный статус', async () => {
        await expect(
            validate({ ...grafanaBody, status: 'pending' }),
        ).rejects.toThrow();
    });
});
