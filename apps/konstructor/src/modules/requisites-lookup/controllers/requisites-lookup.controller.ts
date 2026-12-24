import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, PortalSessionProtected } from '@lib/auth';
import { RequisitesErrorDto } from '../dto/requisites-error.dto';
import {
    RequisitesBankLookupDto,
    RequisitesLookupDto,
} from '../dto/requisites-lookup.dto';
import {
    RequisitesBankResponseDto,
    RequisitesLookupResponseDto,
} from '../dto/requisites-party.dto';
import { RequisitesLookupUseCase } from '../use-cases/requisites-lookup.use-case';

const ERROR_DESCRIPTION =
    'Ошибка для менеджера (`message` и `code`): неверный ИНН, ОГРН, КПП или БИК; ' +
    'поиск выключен настройкой портала; сервис не настроен, недоступен или лимит запросов исчерпан.';

/**
 * Реквизиты клиента по ИНН и БИК для формы конструктора. Обе ручки POST с
 * телом: guard сессии портала сверяет домен только из тела запроса.
 */
@ApiTags('KonstructorRequisites')
@Controller('konstructor/requisites')
export class RequisitesLookupController {
    constructor(private readonly useCase: RequisitesLookupUseCase) {}

    @Post('lookup')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true })
    @ApiOperation({
        summary: 'Организация или ИП по ИНН или ОГРН',
        description:
            'Данные открытых реестров через DaData: название, КПП, ОГРН, ' +
            'адрес (строкой и по частям), руководитель, ОКПО, ОКТМО, ОКВЭД, ' +
            'статус. У юрлица с филиалами записей несколько, `kpp` выбирает ' +
            'филиал. Ответы кэшируются: найденное на сутки, пустое на час. ' +
            'Нужен Bearer сессии портала (POST auth/portal-session).',
    })
    @ApiBody({
        type: RequisitesLookupDto,
        description: 'Домен портала и ИНН или ОГРН (КПП по желанию).',
    })
    @ApiOkResponse({
        type: RequisitesLookupResponseDto,
        description: 'Найденные записи; ничего не найдено: пустой массив.',
    })
    @ApiBadRequestResponse({
        type: RequisitesErrorDto,
        description: ERROR_DESCRIPTION,
    })
    async lookup(
        @Body() dto: RequisitesLookupDto,
        @CurrentUser('bitrixUserId') userId: string | undefined,
    ): Promise<RequisitesLookupResponseDto> {
        return await this.useCase.lookup(dto, userId);
    }

    @Post('bank')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true })
    @ApiOperation({
        summary: 'Банк по БИК',
        description:
            'Название, корреспондентский счёт, адрес, SWIFT, ИНН и КПП банка. ' +
            'Ответы кэшируются: найденное на сутки, «не найден» на час. ' +
            'Нужен Bearer сессии портала (POST auth/portal-session).',
    })
    @ApiBody({
        type: RequisitesBankLookupDto,
        description: 'Домен портала и БИК.',
    })
    @ApiOkResponse({
        type: RequisitesBankResponseDto,
        description: 'Банк или null, если по БИК ничего нет.',
    })
    @ApiBadRequestResponse({
        type: RequisitesErrorDto,
        description: ERROR_DESCRIPTION,
    })
    async bank(
        @Body() dto: RequisitesBankLookupDto,
        @CurrentUser('bitrixUserId') userId: string | undefined,
    ): Promise<RequisitesBankResponseDto> {
        return await this.useCase.bank(dto, userId);
    }
}
