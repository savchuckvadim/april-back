import {
    Body,
    Controller,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Post,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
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
    KonstructorInvoiceGenerateDto,
    KonstructorInvoiceGenerateResponseDto,
} from '../dto/invoice-generate.dto';
import {
    KonstructorInvoiceActionDto,
    KonstructorInvoiceCancelResponseDto,
    KonstructorInvoiceItemDto,
    KonstructorInvoiceListDto,
    KonstructorInvoiceListResponseDto,
    KonstructorInvoiceRemoveResponseDto,
} from '../dto/invoice-api.dto';
import { KonstructorInvoiceApiUseCase } from '../use-cases/invoice-api.use-case';
import { KonstructorInvoiceGenerateUseCase } from '../use-cases/invoice-generate.use-case';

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
    constructor(
        private readonly useCase: KonstructorInvoiceApiUseCase,
        private readonly generateUseCase: KonstructorInvoiceGenerateUseCase,
    ) {}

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

    @Post('generate')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @ApiOperation({
        summary: 'Выдать счёт без КП',
        description:
            'Счёт формируется отдельно от КП теми же сервисами. ' +
            'Повтор с тем же `operationId`: пока первый запрос в работе, ' +
            '409; когда готов, тот же ответ без новой выдачи. ' +
            'Проверки: поставщик и шаблон счёта должны быть этого портала ' +
            '(иначе 400), вариант комплекта должен принадлежать сделке (иначе ' +
            'он не используется). ' +
            '1) план счетов и номер: занятый счётом с другим составом ' +
            'заменяется следующим, пустой берётся у нумератора счетов ' +
            'поставщика (журнал включён; нет нумератора: запасной номер, ' +
            'сверенный с журналом, до 11 знаков); новый номер в ' +
            '`invoiceNumber`, причина в `warnings`; в поле сделки номер ' +
            'пишется после выдачи; 2) сборка: `pdf` рисуется сразу в PDF ' +
            'по реквизитам поставщика, `word` собирается в DOCX по шаблону ' +
            'счёта портала (в PDF не переводится); 3) файл на Диск Битрикса ' +
            'и комментарий в таймлайн сделки; Диск не принял файл: в сделке ' +
            'ссылка на наш сервер, `savedToDeal: false`, причина в ' +
            '`warnings`; дальше четыре независимых шага идут параллельно и ' +
            'не отменяют выдачу: 4) при `salesFlow: true` документ «счёт» ' +
            'уходит в поток продаж (событие с номером `operationId`, ' +
            'сумма и строки только по выставленным наборам); 5) строки журнала счетов пишутся сразу, их id ' +
            'в `invoices[].id` (журнал на портале выключен: счёт выдаётся ' +
            'как обычно, сторож номера не работает, `id` равен null); ' +
            '`variantSmartId` и id файла Диска попадают в журнал, варианту ' +
            'ставится стадия «Счёт» (только вперёд); 6) `cancelInvoiceIds`: ' +
            'после выдачи указанные счета аннулируются от имени ' +
            'пользователя сессии, но только если все выданные счета ' +
            'записаны в журнал; отказ (оплачен, чужая сделка, не найден) ' +
            'попадает в `warnings` и выдачу не отменяет. Счёт не собран ' +
            '(нет шаблона счёта для `word`, не найдены реквизиты ' +
            'поставщика для `pdf`, флаги счёта выключены): 400 с причиной, ' +
            'в сделку ничего не пишется. Нужен Bearer сессии портала ' +
            '(POST auth/portal-session).',
    })
    @ApiBody({
        type: KonstructorInvoiceGenerateDto,
        description: 'Состав счёта, сделка, формат и действия вокруг выдачи.',
    })
    @ApiOkResponse({
        type: KonstructorInvoiceGenerateResponseDto,
        description: 'Выданные счета, предупреждения и время выполнения.',
    })
    @ApiBadRequestResponse({
        description:
            'Счёт не собран или запрос не проходит проверки (чужой поставщик ' +
            'или шаблон, для пустого номера не нашлось свободного): причина ' +
            'в тексте ошибки.',
    })
    @ApiConflictResponse({
        description:
            'Счёт с этим `operationId` уже формируется: повторить позже.',
    })
    async generate(
        @Body() dto: KonstructorInvoiceGenerateDto,
        @CurrentUser('bitrixUserId') actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceGenerateResponseDto> {
        return await this.generateUseCase.execute(dto, actorUserId);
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
            '409. В таймлайн сделки уходит комментарий. Если по счёту выдана ' +
            'ссылка на оплату, она продолжает работать: об этом предупреждение ' +
            'в `warnings` и строка в комментарии.',
    })
    @ApiParam(ID_PARAM)
    @ApiBody({
        type: KonstructorInvoiceActionDto,
        description: ACTION_BODY_DESCRIPTION,
    })
    @ApiOkResponse({
        type: KonstructorInvoiceCancelResponseDto,
        description:
            'Обновлённый счёт и предупреждения (по счёту выдана ссылка на оплату: она продолжает работать).',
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
    ): Promise<KonstructorInvoiceCancelResponseDto> {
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
            'числе снятые, и операции 1С по счёту): иначе 409. Счёт, по ' +
            'которому выдана ссылка на оплату, удалить нельзя (400): только ' +
            'аннулировать.',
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
