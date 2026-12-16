import {
    Body,
    Controller,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Post,
} from '@nestjs/common';
import {
    ApiBody,
    ApiConflictResponse,
    ApiForbiddenResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, PortalSessionProtected } from '@lib/auth';
import {
    KonstructorInvoiceActionDto,
    KonstructorInvoiceItemDto,
    KonstructorInvoiceListDto,
    KonstructorInvoiceListResponseDto,
    KonstructorInvoiceRemoveResponseDto,
} from '../dto/invoice-api.dto';
import { KonstructorInvoiceApiUseCase } from '../use-cases/invoice-api.use-case';

const ID_PARAM = {
    name: 'id',
    description: 'Id счёта из списка (`items[].id`).',
    type: String,
    example: '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
} as const;

const ACTION_BODY_DESCRIPTION =
    'Домен портала, сделка вкладки и сотрудник, который делает действие.';

const JOURNAL_OFF_DESCRIPTION =
    'Журнал счетов на портале выключен (настройка «Счета в конструкторе»), ' +
    'либо токен другого портала или пользователя: domain или ' +
    'requesterUserId не совпадают с сессией; «Смотреть как…» на записи закрыт.';

/**
 * Вкладка «Счета» конструктора. Все ручки POST с телом: guard сессии портала
 * сверяет домен только из тела запроса.
 */
@ApiTags('KonstructorInvoices')
@Controller('konstructor/invoices')
export class KonstructorInvoiceApiController {
    constructor(private readonly useCase: KonstructorInvoiceApiUseCase) {}

    @Post('list')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true })
    @ApiOperation({
        summary: 'Счета сделки (и варианта) из журнала',
        description:
            'Все версии счетов сделки, свежие первыми; `variantSmartId` ' +
            'сужает список до одного варианта комплекта. У каждого счёта ' +
            'бэк считает доступные действия (`canCancel`, `canRestore`, ' +
            '`canRemove`). Журнал на портале выключен — пустой список. ' +
            'Нужен Bearer сессии портала (POST auth/portal-session).',
    })
    @ApiBody({
        type: KonstructorInvoiceListDto,
        description: 'Домен, сделка и необязательный вариант.',
    })
    @ApiOkResponse({
        type: KonstructorInvoiceListResponseDto,
        description: 'Счета сделки.',
    })
    async list(
        @Body() dto: KonstructorInvoiceListDto,
    ): Promise<KonstructorInvoiceListResponseDto> {
        return await this.useCase.list(dto);
    }

    @Post(':id/cancel')
    @HttpCode(200)
    @ApiForbiddenResponse({ description: JOURNAL_OFF_DESCRIPTION })
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @ApiOperation({
        summary: 'Аннулировать счёт',
        description:
            'Счёт получает статус `cancelled`. Нельзя, если по нему есть ' +
            'оплата (`paid`, `partial`) или активные доли платежей 1С: ' +
            '409. В таймлайн сделки уходит комментарий.',
    })
    @ApiParam(ID_PARAM)
    @ApiBody({
        type: KonstructorInvoiceActionDto,
        description: ACTION_BODY_DESCRIPTION,
    })
    @ApiOkResponse({
        type: KonstructorInvoiceItemDto,
        description: 'Обновлённый счёт.',
    })
    @ApiNotFoundResponse({
        description: 'Счёта нет в сделке из запроса.',
    })
    @ApiConflictResponse({
        description: 'Счёт оплачен, имеет доли платежей или уже аннулирован.',
    })
    async cancel(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: KonstructorInvoiceActionDto,
        @CurrentUser('bitrixUserId') actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceItemDto> {
        return await this.useCase.cancel(id, dto, actorUserId);
    }

    @Post(':id/restore')
    @HttpCode(200)
    @ApiForbiddenResponse({ description: JOURNAL_OFF_DESCRIPTION })
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @ApiOperation({
        summary: 'Вернуть аннулированный счёт в работу',
        description:
            'Аннулированный счёт получает статус `issued`, отметки ' +
            'аннулирования очищаются. Неаннулированный счёт: 409.',
    })
    @ApiParam(ID_PARAM)
    @ApiBody({
        type: KonstructorInvoiceActionDto,
        description: ACTION_BODY_DESCRIPTION,
    })
    @ApiOkResponse({
        type: KonstructorInvoiceItemDto,
        description: 'Обновлённый счёт.',
    })
    @ApiNotFoundResponse({
        description: 'Счёта нет в сделке из запроса.',
    })
    @ApiConflictResponse({ description: 'Счёт не аннулирован.' })
    async restore(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: KonstructorInvoiceActionDto,
        @CurrentUser('bitrixUserId') actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceItemDto> {
        return await this.useCase.restore(id, dto, actorUserId);
    }

    @Post(':id/remove')
    @HttpCode(200)
    @ApiForbiddenResponse({ description: JOURNAL_OFF_DESCRIPTION })
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @ApiOperation({
        summary: 'Удалить аннулированный счёт',
        description:
            'Строка журнала удаляется совсем, файл счёта помечается ' +
            'удалённым на Диске Битрикса (сбой Диска удаление не ' +
            'отменяет), в таймлайн сделки уходит комментарий. Только ' +
            'аннулированный счёт без истории оплат (доли платежей, в том ' +
            'числе снятые, и операции 1С по счёту): иначе 409.',
    })
    @ApiParam(ID_PARAM)
    @ApiBody({
        type: KonstructorInvoiceActionDto,
        description: ACTION_BODY_DESCRIPTION,
    })
    @ApiOkResponse({
        type: KonstructorInvoiceRemoveResponseDto,
        description: 'Счёт удалён.',
    })
    @ApiNotFoundResponse({
        description: 'Счёта нет в сделке из запроса.',
    })
    @ApiConflictResponse({
        description:
            'Счёт не аннулирован или у него есть история оплат: его можно только аннулировать.',
    })
    async remove(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: KonstructorInvoiceActionDto,
        @CurrentUser('bitrixUserId') actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceRemoveResponseDto> {
        return await this.useCase.remove(id, dto, actorUserId);
    }
}
