import { GrafanaAlertController } from '../grafana-alert.controller';
import { TelegramService } from '../../telegram.service';
import { GRAFANA_ALERT_STATUS } from '../grafana-alert.const';

describe('GrafanaAlertController', () => {
    it('отправляет текст пачки через общий TelegramService', async () => {
        const sendMessage = jest.fn().mockResolvedValue(undefined);
        const controller = new GrafanaAlertController({
            sendMessage,
        } as unknown as TelegramService);

        await controller.receive({
            status: GRAFANA_ALERT_STATUS.FIRING,
            alerts: [
                {
                    status: GRAFANA_ALERT_STATUS.FIRING,
                    labels: { alertname: 'Очередь' },
                },
            ],
        });

        expect(sendMessage).toHaveBeenCalledWith(
            'Grafana: тревога\n🔥 Очередь',
        );
    });
});
