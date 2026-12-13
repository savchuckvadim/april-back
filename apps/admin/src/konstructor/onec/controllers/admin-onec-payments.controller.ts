import {
    Body,
    Controller,
    Get,
    Param,
    ParseUUIDPipe,
    Post,
    Query,
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { Role, Roles } from '@lib/auth';
import { pageResult, resolvePage } from '@lib/shared';
import {
    AdminOnecBackfillResultDto,
    AdminOnecPaymentDto,
    AdminOnecPaymentListDto,
    AdminOnecPaymentsQueryDto,
    AdminOnecPortalDto,
    AdminOnecResolveDto,
} from '../dto/admin-onec-payments.dto';
import { AdminOnecPaymentsService } from '../services/admin-onec-payments.service';

const PAGE = { pageSize: 30, maxPageSize: 100 };

/**
 * Оплаты из 1С в админке: разбор спорных, ручная привязка к версии счёта и
 * отвязка. Доступ — SUPER_USER.
 */
@ApiTags('Admin Konstructor 1C')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/konstructor/onec/payments')
export class AdminOnecPaymentsController {
    constructor(private readonly service: AdminOnecPaymentsService) {}

    @Get()
    @ApiOperation({
        summary: 'Оплаты из 1С портала',
        description:
            'Операции, свежие первыми: что прислала 1С (номер, дата, ИНН, сумма, назначение, ссылки на счета), чем кончилась обработка, на какие счета разложено, и кандидаты для ручной привязки — все версии номеров из ссылок или открытые счета клиента. Фильтры: state, from.',
    })
    @ApiOkResponse({ type: AdminOnecPaymentListDto })
    async list(
        @Query() query: AdminOnecPaymentsQueryDto,
    ): Promise<AdminOnecPaymentListDto> {
        const window = resolvePage(query, PAGE);
        const slice = await this.service.list(
            query.portalId,
            {
                from: query.from ? new Date(query.from) : null,
                state: query.state ?? null,
            },
            window,
        );
        return pageResult(slice, window);
    }

    @Post(':id/resolve')
    @ApiOperation({
        summary: 'Привязать оплату к версиям счетов',
        description:
            'Доли платежа заменяются указанными (у единственного счёта сумму можно не задавать — вся сумма платежа), операция получает state = resolved, способ manual. В сделку уходит «счёт оплачен» или «оплачен частично», в Telegram — строка журнала обмена.',
    })
    @ApiOkResponse({ type: AdminOnecPaymentDto })
    async resolve(
        @Param('id', new ParseUUIDPipe()) id: string,
        @Body() dto: AdminOnecResolveDto,
    ): Promise<AdminOnecPaymentDto> {
        return this.service.resolve(
            dto.portalId,
            id,
            dto.allocations.map(entry => ({
                invoiceId: entry.invoiceId,
                sum: entry.sum ?? null,
            })),
        );
    }

    @Post(':id/release')
    @ApiOperation({
        summary: 'Отвязать оплату',
        description:
            'Все доли платежа снимаются, операция снова unmatched. В сделку уходит «оплата снята» по каждому затронутому счёту.',
    })
    @ApiOkResponse({ type: AdminOnecPaymentDto })
    async release(
        @Param('id', new ParseUUIDPipe()) id: string,
        @Body() dto: AdminOnecPortalDto,
    ): Promise<AdminOnecPaymentDto> {
        return this.service.release(dto.portalId, id);
    }

    @Post('backfill')
    @ApiOperation({
        summary: 'Временная ручка: перенос журнала до 14.12',
        description:
            'Один раз после миграции 2026_12_14_120000: строкам журнала без отпечатка считается отпечаток по их полям, найденные раньше оплаты получают долю на свой счёт (отменённые позже и уже разложенные пропускаются). Событий в сделку нет. Повторный вызов ничего не меняет.',
    })
    @ApiOkResponse({ type: AdminOnecBackfillResultDto })
    async backfill(
        @Body() dto: AdminOnecPortalDto,
    ): Promise<AdminOnecBackfillResultDto> {
        return this.service.backfill(dto.portalId);
    }
}
