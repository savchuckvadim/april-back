import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Post,
    Query,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiConflictResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles, type AuthUser } from '@lib/auth';
import {
    CallCatchUpStartDto,
    CallCatchUpStateDto,
} from '../dto/call-catch-up.dto';
import { CallOperationQueryDto } from '../dto/call-operation.dto';
import { CallCatchUpService } from '../services/call-catch-up.service';

/** Раздел админки «Догон звонков за период» — один путь для запуска и опроса. */
export const CALL_CATCH_UP_ADMIN_PATH = 'admin/call-report/catch-up';
export const CALL_CATCH_UP_ADMIN_TAG = 'Admin Call Catch-up';

/**
 * Догон звонков портала за период из админки. Живёт только в apps/admin:
 * ставит задание воркеру event-sales и читает состояние из Redis. Запуск
 * расходует деньги (распознавание и разбор) и пишет в Битрикс клиента —
 * только суперпользователь.
 */
@ApiTags(CALL_CATCH_UP_ADMIN_TAG)
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller(CALL_CATCH_UP_ADMIN_PATH)
export class CallCatchUpController {
    constructor(private readonly service: CallCatchUpService) {}

    @Post()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Догнать звонки портала за период',
        description:
            'Ставит задание: скан звонков портала за указанные дни с ' +
            'настройками портала (минимальная длительность, список ' +
            'сотрудников, только отдел продаж). Режим count — только ' +
            'подсчёт и сверка с телефонией: те же правила отбора, ничего не ' +
            'ставится в очередь и не пишется; в итоге счётчики (найдено, уже ' +
            'обработано, возьмётся, из них не из сделки и лида и со сделкой, ' +
            'не из сделки, без записи, слишком свежие), раскладка ' +
            '«возьмётся» по длительности и сверка: сколько звонков в ' +
            'телефонии, распознано, разобрано, признано «не разговором о ' +
            'продаже», ждёт, и список звонков, которых у нас нет. Режим run ' +
            '— ставит на распознавание и разбор не больше maxCalls звонков, ' +
            'самые старые первыми, по умолчанию без карточек в Битриксе ' +
            '(разбор остаётся в базе); повторный запуск продолжает с того, ' +
            'что ещё не взято. Одна операция на портал одновременно. Отвечает сразу ' +
            'состоянием «в очереди»; итог читается опросом.',
    })
    @ApiBody({
        type: CallCatchUpStartDto,
        description: 'Портал, период и режим догона.',
    })
    @ApiOkResponse({
        description: 'Догон поставлен в очередь.',
        type: CallCatchUpStateDto,
    })
    @ApiBadRequestResponse({
        description:
            'Период неверный (глубже 62 суток, конец в будущем, начало позже ' +
            'конца) или для запуска не указан maxCalls.',
    })
    @ApiConflictResponse({
        description: 'На этом портале уже идёт догон.',
    })
    start(
        @Body() dto: CallCatchUpStartDto,
        @CurrentUser() user?: AuthUser,
    ): Promise<CallCatchUpStateDto> {
        return this.service.start({
            domain: dto.domain,
            dateFrom: dto.dateFrom,
            dateTo: dto.dateTo,
            mode: dto.mode,
            maxCalls: dto.maxCalls,
            createSmartItem: dto.createSmartItem,
            requestedBy: user?.login ?? undefined,
        });
    }

    @Get()
    @ApiOperation({
        summary: 'Состояние догона звонков',
        description:
            'Состояние и, когда готово, итог догона по номеру из ответа на ' +
            'запуск. Хранится сутки; только чтение.',
    })
    @ApiOkResponse({
        description: 'Состояние догона.',
        type: CallCatchUpStateDto,
    })
    @ApiNotFoundResponse({
        description: 'Догона с таким номером нет или срок хранения вышел.',
    })
    status(
        @Query() query: CallOperationQueryDto,
    ): Promise<CallCatchUpStateDto> {
        return this.service.status(query.operationId);
    }
}
