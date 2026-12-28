import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadGatewayResponse,
    ApiBadRequestResponse,
    ApiBody,
    ApiConflictResponse,
    ApiForbiddenResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, PortalSessionProtected } from '@lib/auth';
import { positiveUserId } from '../../../modules/konstructor-invoice-api/lib/positive-user-id';
import {
    DirectServiceDealDto,
    DirectServiceDealPrepareDto,
    DirectServiceDealPrepareResponseDto,
    DirectServiceDealResponseDto,
} from '../dto/direct-service-deal.dto';
import { DirectServiceDealUseCase } from '../use-cases/direct-service-deal.use-case';

const FORBIDDEN_DESCRIPTION =
    'Токен другого портала: domain не совпадает с сессией; ' +
    '«Смотреть как…» на записи закрыт.';

/**
 * Облегчённая передача в отдел сервиса. Обе ручки POST с телом: guard сессии
 * портала сверяет домен только из тела запроса.
 */
@ApiTags('KonstructorSupply')
@Controller('supply/direct-service-deal')
export class DirectServiceDealController {
    constructor(private readonly useCase: DirectServiceDealUseCase) {}

    @Post('prepare')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true })
    @ApiOperation({
        summary: 'Данные для окна «Передать в отдел сервиса»',
        description:
            'Компания сделки, её текущий рег. лист, id комплектов в АРМ из ' +
            'сделки и сервисная сделка, если по этой базовой её уже ' +
            'создавали: тогда конструктор спрашивает, обновить её или ' +
            'создать новую. Нужен Bearer сессии портала ' +
            '(POST auth/portal-session).',
    })
    @ApiBody({
        type: DirectServiceDealPrepareDto,
        description: 'Домен портала и сделка отдела продаж.',
    })
    @ApiOkResponse({
        type: DirectServiceDealPrepareResponseDto,
        description: 'Текущие значения для окна.',
    })
    @ApiBadRequestResponse({
        description:
            'Настройка `supply_light_handover_enabled` на портале выключена ' +
            'или сделка не найдена: причина в тексте ошибки.',
    })
    @ApiForbiddenResponse({ description: FORBIDDEN_DESCRIPTION })
    async prepare(
        @Body() body: DirectServiceDealPrepareDto,
    ): Promise<DirectServiceDealPrepareResponseDto> {
        return await this.useCase.prepare(body);
    }

    @Post()
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @ApiOperation({
        summary: 'Передать клиента в отдел сервиса без заявки RPA',
        description:
            'Сервисная сделка создаётся (mode = create) или обновляется ' +
            '(mode = update, targetDealId) сразу. В неё переезжают поля ' +
            'формы и исходной сделки, контакты, товары, отчёт о поставке, ' +
            'договор и счёт, сборка конструктора и проданные варианты ' +
            'комплекта; компания и контакты переходят менеджеру ОС, рег. ' +
            'лист пишется в компанию, id комплектов в АРМ в обе сделки, ' +
            'документы ложатся на Диск, в ленты обеих сделок идут записи со ' +
            'ссылками. Сбой любого шага после записи сделки её не отменяет: ' +
            'причина в `warnings`. Повтор с тем же `operationId` второй ' +
            'сделки не создаёт, поправленные в окне данные записываются в ' +
            'уже созданную. Задачи ОРК не ставятся: они привязаны к заявке ' +
            'RPA. Нужен Bearer сессии портала.',
    })
    @ApiBody({
        type: DirectServiceDealDto,
        description:
            'Тело заявки поставки и поля окна: менеджер ОС, рег. лист, id ' +
            'комплектов, ключ операции, режим.',
    })
    @ApiOkResponse({
        type: DirectServiceDealResponseDto,
        description: 'Id сервисной сделки, что с ней сделано и что не удалось.',
    })
    @ApiBadRequestResponse({
        description:
            'Передача выключена на портале, нет сделки или сервисной ' +
            'воронки, выбранная сервисная сделка чужая или закрыта, в сделке ' +
            'сменилась компания.',
    })
    @ApiConflictResponse({
        description:
            'Передача этой сделки уже идёт, или есть сервисная сделка, ' +
            'которой окно менеджеру не показало (knownServiceDealId).',
    })
    @ApiBadGatewayResponse({
        description:
            'Битрикс не ответил на проверку или отказал в записи: причина в ' +
            'тексте ошибки, повторить можно сразу.',
    })
    @ApiForbiddenResponse({ description: FORBIDDEN_DESCRIPTION })
    async create(
        @Body() body: DirectServiceDealDto,
        @CurrentUser('bitrixUserId') actorUserId: unknown,
    ): Promise<DirectServiceDealResponseDto> {
        return await this.useCase.execute(body, positiveUserId(actorUserId));
    }
}
