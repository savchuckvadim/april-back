import { Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CallingEventDto } from '../dto/calling-event.dto';
import { CallingEventResponseDto } from '../dto/calling-event-response.dto';
import { CallEventQueueService } from '../queue/call-event-queue.service';

/**
 * Приём отчётов менеджеров отдела сервиса. Кладёт отчёт в очередь и сразу
 * отвечает `{ resultCode: 0 }`; вся обработка идёт в воркере.
 */
@ApiTags('Event Service Calling')
@Controller('event-service/calling')
export class CallEventController {
    private readonly logger = new Logger(CallEventController.name);

    constructor(private readonly queueService: CallEventQueueService) {}

    @ApiOperation({
        summary: 'Отчёт менеджера о звонке',
        description:
            'Принимает отчёт менеджера отдела сервиса из приложения в ' +
            'Битрикс24, ставит его в очередь и сразу отвечает resultCode=0. ' +
            'Обработка идёт следом: задачи, таймлайн, «ОРК История», поля ' +
            'компании и сделки, карточки «Отчёт за месяц». Повтор с тем же ' +
            'operationId получает такой же ответ, но второй раз не ' +
            'обрабатывается; сорвавшийся отчёт продолжается с места сбоя.',
    })
    @ApiBody({
        type: CallingEventDto,
        description: 'Что было на звонке и что запланировано дальше.',
    })
    @ApiOkResponse({
        description: 'Событие принято и поставлено в очередь.',
        type: CallingEventResponseDto,
    })
    @Post()
    @HttpCode(200)
    async handle(
        @Body() dto: CallingEventDto,
    ): Promise<CallingEventResponseDto> {
        this.logger.log(
            `calling: domain=${dto.domain}, company=${dto.bx?.companyId}, ` +
                `deal=${dto.bx?.dealId}, operation=${dto.operationId ?? 'нет'}`,
        );
        await this.queueService.enqueue(dto);
        return { resultCode: 0 };
    }
}
