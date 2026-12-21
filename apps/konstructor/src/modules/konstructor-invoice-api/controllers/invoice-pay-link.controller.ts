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
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, PortalSessionProtected } from '@lib/auth';
import {
    InvoicePayLinkCreateDto,
    InvoicePayLinkErrorDto,
    InvoicePayLinkResponseDto,
} from '../dto/invoice-pay-link.dto';
import { InvoicePayLinkUseCase } from '../use-cases/invoice-pay-link.use-case';

/**
 * Ссылка на оплату счёта физлица. Ручка POST с телом: guard сессии портала
 * сверяет домен только из тела запроса.
 */
@ApiTags('KonstructorInvoices')
@Controller('konstructor/invoices')
export class InvoicePayLinkController {
    constructor(private readonly useCase: InvoicePayLinkUseCase) {}

    @Post(':id/pay-link')
    @HttpCode(200)
    @PortalSessionProtected({ enforce: true, viewAs: false })
    @ApiOperation({
        summary: 'Ссылка на оплату счёта физлица (СБП)',
        description:
            'Сервер оплат выдаёт постоянную ссылку на оплату счёта; ' +
            '`email` нужен для чека (54-ФЗ). Условия: настройка портала ' +
            '«Ссылка на оплату счёта для физлиц» включена, счёт этого ' +
            'портала, тип клиента — физлицо, статус «выдан» или «частично ' +
            'оплачен», версия счёта актуальная, поставщик сопоставлен с ' +
            'организацией сервера оплат по ИНН. Сумма к оплате: у выданного ' +
            'счёта вся сумма, у частично оплаченного остаток. Повтор для ' +
            'счёта с уже выданной ссылкой возвращает сохранённую ссылку без ' +
            'обращения к сервису (чек уходит на почту первой выдачи, при ' +
            'другой почте в `warnings` предупреждение); если сумма к оплате ' +
            'с тех пор изменилась, отказ `PAY_LINK_AMOUNT_CHANGED`. Первая ' +
            'выдача пишет комментарий в таймлайн сделки (не пишется, если ' +
            'сервис сообщает, что ссылка уже оплачена); не записался — ' +
            'ссылка всё равно отдаётся, причина в `warnings`. Сбой сервиса ' +
            'оплат не меняет счёт и журнал. Ошибки приходят с кодом ' +
            '`PAY_LINK_*`. Нужен Bearer сессии портала (POST ' +
            'auth/portal-session).',
    })
    @ApiParam({
        name: 'id',
        description: 'Id счёта из списка (`items[].id`).',
        type: String,
        example: '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
    })
    @ApiBody({
        type: InvoicePayLinkCreateDto,
        description: 'Домен портала и e-mail клиента для чека.',
    })
    @ApiOkResponse({
        type: InvoicePayLinkResponseDto,
        description: 'Ссылка на оплату и предупреждения.',
    })
    @ApiBadRequestResponse({
        type: InvoicePayLinkErrorDto,
        description:
            'Отказ для менеджера (`message` и `code`): настройка выключена, ' +
            'счёт не найден, не физлицо, статус или версия не подходят, ' +
            'нечего оплачивать, поставщик не сопоставлен, неверный e-mail, ' +
            'сервис оплат не принял данные, не настроен или не отвечает.',
    })
    async create(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: InvoicePayLinkCreateDto,
        @CurrentUser('bitrixUserId') actorUserId: string | undefined,
    ): Promise<InvoicePayLinkResponseDto> {
        return await this.useCase.create(id, dto, actorUserId);
    }
}
