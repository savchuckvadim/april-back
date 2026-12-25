import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
    ApiBody,
    ApiNoContentResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '@lib/auth';
import { FirstLoadReportDto } from './dto/first-load-report.dto';
import { FirstLoadMetricsService } from './first-load-metrics.service';
import { FIRST_LOAD_ROUTE } from './first-load.const';
import { clientAddressOf } from './lib/client-address.util';

/**
 * Приём замеров первой загрузки с фронтов. Ручка открытая: приложение шлёт
 * замер и тогда, когда сессия портала не открылась или вкладку закрыли.
 */
@ApiTags('Telemetry')
@Controller(FIRST_LOAD_ROUTE)
export class FirstLoadController {
    constructor(private readonly metrics: FirstLoadMetricsService) {}

    @Public()
    @Post()
    @HttpCode(204)
    @ApiOperation({
        summary: 'Замер первой загрузки приложения',
        description:
            'Принимает один замер на открытие страницы: сколько прошло от ' +
            'открытия до первых цифр, чем открытие кончилось и какие стадии ' +
            'пройдены. Портал берётся только из токена сессии (Authorization: ' +
            'Bearer), без него — «неизвестный». Тело — JSON; при закрытии ' +
            'вкладки допустим тот же JSON с типом text/plain ' +
            '(navigator.sendBeacon). Ответ всегда 204: незнакомые значения ' +
            'учитываются как other, лишние поля отбрасываются, замеры сверх ' +
            'предела частоты и нечитаемое тело не записываются.',
    })
    @ApiBody({
        type: FirstLoadReportDto,
        description: 'Замер одного открытия приложения.',
    })
    @ApiNoContentResponse({
        description: 'Запрос принят (в том числе если замер не записан).',
    })
    report(@Body() body: unknown, @Req() request: Request): void {
        this.metrics.accept({
            body,
            authorization: request.headers.authorization,
            address: clientAddressOf(request),
        });
    }
}
