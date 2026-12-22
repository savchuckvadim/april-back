import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AprilConnectHealthClient } from '@lib/april-connect';
import { CallSource } from '@lib/core/call-context';
import { CronOncePerCluster } from '@lib/core/schedule';
import { formatAprilConnectHealthAlert } from './april-connect-health.alert';

/** Имя крона — в логе и в отчёте кронов. */
export const APRIL_CONNECT_HEALTH_CRON_NAME =
    'konstructor-april-connect-health';

/** Раз в день в 09:00 по Москве (часовой пояс — в опциях @Cron). */
export const APRIL_CONNECT_HEALTH_CRON = '0 0 9 * * *';
export const APRIL_CONNECT_HEALTH_CRON_TIME_ZONE = 'Europe/Moscow';

/**
 * Ежедневная проверка сервера ссылок на оплату (april-connect, /api/health
 * и /api/ready). Сбой — одна тревога в Telegram (бот «Тревоги
 * разработчика», `{ telegram: true }`): что упало, сервер, время. Всё
 * зелёное — тишина. Ключ не задан — функция выключена, тоже тишина.
 * Ошибка внутри крона приложение не роняет.
 */
@Injectable()
export class AprilConnectHealthScheduler {
    private readonly logger = new Logger(AprilConnectHealthScheduler.name);

    constructor(private readonly health: AprilConnectHealthClient) {}

    @CronOncePerCluster(APRIL_CONNECT_HEALTH_CRON_NAME)
    @Cron(APRIL_CONNECT_HEALTH_CRON, {
        name: APRIL_CONNECT_HEALTH_CRON_NAME,
        timeZone: APRIL_CONNECT_HEALTH_CRON_TIME_ZONE,
    })
    @CallSource(
        'cron:april-connect-health',
        'Крон: ежедневная проверка сервера ссылок на оплату',
    )
    async tick(): Promise<void> {
        try {
            const report = await this.health.check();
            if (!report.configured) {
                this.logger.debug(
                    'Проверка сервера оплат пропущена: ключ april-connect не задан, функция выключена',
                );
                return;
            }
            if (report.ok) {
                this.logger.debug(
                    `Сервер оплат ${report.server ?? ''} в порядке, проверка шла ${report.durationMs} мс`,
                );
                return;
            }
            this.logger.error(formatAprilConnectHealthAlert(report), {
                telegram: true,
            });
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.error(
                `Ежедневная проверка сервера оплат не выполнилась: ${message}`,
                { telegram: true },
            );
        }
    }
}
