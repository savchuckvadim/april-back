import { Body, Controller, Post } from '@nestjs/common';

import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InitDealDto } from './dto/init-deal.dto';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { dispatchInitDealJob } from './lib/init-deal-job';

@ApiTags('Konstructor')
@Controller('supply')
export class InitDealController {
    constructor(private readonly dispatcher: QueueDispatcherService) {}

    /**
     * Вебхук робота заявки RPA «Поставка». Отвечает сразу: сделку создаёт
     * джоба SERVICE_DEAL_INIT (повторы, идемпотентность, подстраховка — в
     * README модуля). Пока джоба заявки в очереди, второй вызов её не
     * дублирует.
     */
    @ApiOperation({ summary: 'Init deal' })
    @Post('init-deal')
    async initDeal(@Body() body: InitDealDto) {
        await dispatchInitDealJob(this.dispatcher, body);
        return true;
    }
}
