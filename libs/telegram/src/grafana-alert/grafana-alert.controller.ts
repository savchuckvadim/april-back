import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiBody,
    ApiNoContentResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { Public } from '@lib/auth';
import { TelegramService } from '../telegram.service';
import { GrafanaAlertWebhookDto } from './dto/grafana-alert-webhook.dto';
import { formatGrafanaAlertMessage } from './grafana-alert-message.util';
import { GrafanaAlertTokenGuard } from './grafana-alert-token.guard';

/**
 * Приём тревог Grafana. Сама Grafana до api.telegram.org с прода не достаёт
 * (Telegram доступен только через наш исходящий прокси с токеном), поэтому
 * она шлёт вебхук сюда, а сообщение уходит общим TelegramService.
 */
@ApiTags('Telegram')
@ApiBearerAuth()
@Controller('telegram')
export class GrafanaAlertController {
    constructor(private readonly telegramService: TelegramService) {}

    @ApiOperation({
        summary: 'Принять тревогу Grafana и отправить её в Telegram',
        description:
            'Вебхук контакта Grafana Alerting. Нужен заголовок Authorization: Bearer с секретом GRAFANA_ALERT_WEBHOOK_TOKEN.',
    })
    @ApiBody({ type: GrafanaAlertWebhookDto })
    @ApiNoContentResponse({ description: 'Тревога передана на отправку.' })
    @Public()
    @UseGuards(GrafanaAlertTokenGuard)
    @HttpCode(204)
    @Post('grafana-alert')
    async receive(@Body() dto: GrafanaAlertWebhookDto): Promise<void> {
        await this.telegramService.sendMessage(formatGrafanaAlertMessage(dto));
    }
}
