import { Injectable, Logger, Optional } from '@nestjs/common';
import { TelegramService } from '@lib/telegram';
import { RedisService } from '@/core/redis/redis.service';

const ONCE_A_DAY_SECONDS = 24 * 3600;

/**
 * Сообщения вендору о порталах клиентов — Telegram (@lib/telegram,
 * админский чат). Отправка best-effort: сбой не роняет вызвавшего, а сам
 * факт остаётся в журнале bitrix_app_events — его пишет вызывающий.
 */
@Injectable()
export class MarketplaceVendorNotifierService {
    private readonly logger = new Logger(MarketplaceVendorNotifierService.name);

    constructor(
        private readonly redisService: RedisService,
        @Optional() private readonly telegramService?: TelegramService,
    ) {}

    async notify(message: string): Promise<void> {
        if (!this.telegramService) {
            this.logger.warn(
                'TelegramService недоступен — уведомление вендору только в журнале',
            );
            return;
        }
        try {
            await this.telegramService.sendMessage(message);
        } catch (error) {
            this.logger.warn(
                `Не удалось отправить Telegram-уведомление вендору: ${textOf(error)}`,
            );
        }
    }

    /** Повод, который повторяется с каждым открытием, — раз в сутки. */
    async notifyDaily(topic: string, message: string): Promise<void> {
        if (await this.isFirstToday(topic)) {
            await this.notify(message);
        }
    }

    private async isFirstToday(topic: string): Promise<boolean> {
        try {
            const saved = await this.redisService
                .getClient()
                .set(`mp:notify:${topic}`, '1', 'EX', ONCE_A_DAY_SECONDS, 'NX');
            return saved === 'OK';
        } catch (error) {
            // Лучше повторить сообщение, чем промолчать.
            this.logger.warn(
                `Redis недоступен — повтор уведомления не проверен: ${textOf(error)}`,
            );
            return true;
        }
    }
}

function textOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
