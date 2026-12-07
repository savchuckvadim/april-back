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
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Role, Roles, type AuthUser } from '@lib/auth';
import { CallOperationQueryDto } from '../dto/call-operation.dto';
import {
    CallRetranscribeStartDto,
    CallRetranscribeStateDto,
} from '../dto/call-retranscribe.dto';
import { CallRetranscribeService } from '../services/call-retranscribe.service';

/** Раздел админки «Перераспознать звонок» — один путь для запуска и опроса. */
export const CALL_RETRANSCRIBE_ADMIN_PATH = 'admin/call-report/retranscribe';
export const CALL_RETRANSCRIBE_ADMIN_TAG = 'Admin Call Retranscribe';

/**
 * Повторное распознавание звонков портала из админки. Живёт только в
 * apps/admin: ставит задание воркеру event-sales и читает состояние из
 * Redis. Запуск расходует деньги (распознавание, разбор) и обновляет
 * карточки в Битриксе клиента — только суперпользователь.
 */
@ApiTags(CALL_RETRANSCRIBE_ADMIN_TAG)
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller(CALL_RETRANSCRIBE_ADMIN_PATH)
export class CallRetranscribeController {
    constructor(private readonly service: CallRetranscribeService) {}

    @Post()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Перераспознать звонки',
        description:
            'Ставит задание: для каждой расшифровки запись звонка ' +
            'скачивается и распознаётся заново, даже если расшифровка уже ' +
            'готова. После удачного нового распознавания старые ' +
            'классификация и разбор замещаются, затем идут обычные ' +
            'классификация, разбор и обновление карточки в Битриксе. Не ' +
            'удалось — прежняя расшифровка и разбор не меняются. Счётчики ' +
            'отправок в Яндекс и заглушек не сбрасываются. С textOnly ' +
            'заменяется только расшифровка: прежние классификация и разбор ' +
            'остаются, новый разбор не запускается, в Битрикс ничего не ' +
            'пишется — разбор потом обновляется переразбором по списку ' +
            '(admin/ai-analytics/reanalyze-calls). Все номера ' +
            'должны быть расшифровками указанного портала, иначе запрос ' +
            'отклоняется целиком. Отвечает сразу состоянием «в очереди»; ' +
            'итог (сколько поставлено, какие нет и почему) читается опросом.',
    })
    @ApiBody({
        type: CallRetranscribeStartDto,
        description: 'Портал и номера расшифровок, от 1 до 50.',
    })
    @ApiOkResponse({
        description: 'Повторное распознавание поставлено в очередь.',
        type: CallRetranscribeStateDto,
    })
    @ApiBadRequestResponse({
        description:
            'Среди номеров есть расшифровки другого портала или несуществующие.',
    })
    start(
        @Body() dto: CallRetranscribeStartDto,
        @CurrentUser() user?: AuthUser,
    ): Promise<CallRetranscribeStateDto> {
        return this.service.start({
            domain: dto.domain,
            transcriptionIds: dto.transcriptionIds,
            requestedBy: user?.login ?? undefined,
            textOnly: dto.textOnly,
        });
    }

    @Get()
    @ApiOperation({
        summary: 'Состояние повторного распознавания',
        description:
            'Состояние и, когда готово, итог по номеру из ответа на запуск. ' +
            'Хранится сутки; только чтение.',
    })
    @ApiOkResponse({
        description: 'Состояние повторного распознавания.',
        type: CallRetranscribeStateDto,
    })
    @ApiNotFoundResponse({
        description: 'Операции с таким номером нет или срок хранения вышел.',
    })
    status(
        @Query() query: CallOperationQueryDto,
    ): Promise<CallRetranscribeStateDto> {
        return this.service.status(query.operationId);
    }
}
