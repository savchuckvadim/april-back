import {
    Controller,
    Get,
    NotFoundException,
    Param,
    ParseUUIDPipe,
    Query,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiForbiddenResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
    ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { pageResult, resolvePage } from '@lib/shared';
import { KonstructorInvoiceService } from '@app/konstructor/modules/konstructor-invoice';
import { OnecCatalogService } from '@app/konstructor/modules/onec-catalog';
import { OnecKeyGuard } from '../guards/onec-key.guard';
import { OnecTraceInterceptor } from '../interceptors/onec-trace.interceptor';
import { CurrentOnecPortal } from '../guards/onec-portal.decorator';
import {
    OnecInvoiceDetailDto,
    OnecInvoiceListDto,
    OnecInvoiceListQueryDto,
} from '../dto/onec-invoice.dto';
import {
    toOnecInvoiceDetailDto,
    toOnecInvoiceDto,
} from '../lib/to-onec-invoice-dto';
import { ONEC_LIST_PAGE } from '../lib/onec-list-page';
import { toInvoiceFilter } from '../lib/to-invoice-filter';
import { OnecPortal } from '../type/onec-payment.type';

/**
 * Выданные счета портала: что видит 1С. Только чтение. Ключ и включение
 * портала те же, что у оплат.
 */
@ApiTags('1С: обмен')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Нет ключа обмена 1С или он неверный' })
@ApiForbiddenResponse({
    description: 'На портале не включены «Счета и оплаты из 1С»',
})
@UseGuards(OnecKeyGuard)
// каждый запрос 1С и ответ на него — в Telegram
@UseInterceptors(OnecTraceInterceptor)
@Controller('onec')
export class OnecInvoicesController {
    constructor(
        private readonly invoices: KonstructorInvoiceService,
        private readonly catalog: OnecCatalogService,
    ) {}

    @ApiOperation({
        summary: 'Список выданных счетов (все версии)',
        description: [
            'Журнал счетов портала, свежие первыми. Каждая строка — версия счёта со своим id.',
            '',
            'Версии. Под одним номером может быть несколько версий: менеджер пересобирал набор под тем же номером (до 14.12 так бывало часто, с 14.12 сервер в этом случае выдаёт новый номер). Фильтр number вернёт все версии; superseded = true у версий, которые заменены более новой. Заменённую версию тоже могут оплатить: клиент платит по тому PDF, что получил.',
            '',
            'Как 1С узнаёт, какой счёт оплачен: из операции оплаты (GET /api/onec/payments/{operationId} → allocations[].id), а состав берёт детализацией GET /api/onec/invoices/{id}. Искать счёт по номеру в этом списке для загрузки в 1С не нужно.',
            '',
            'Статусы: issued — не оплачен, partial — оплачен частично (платежи копятся), paid — оплачен (допуск копейка), cancelled — отменён. Фильтры: дата выдачи, сделка, ИНН клиента, тип клиента, номер, статус. Пагинация: page с 1, pageSize до 500 (по умолчанию 100); листайте, пока page < pages.',
        ].join('\n'),
    })
    @ApiOkResponse({ type: OnecInvoiceListDto })
    @Get('invoices')
    async list(
        @CurrentOnecPortal() portal: OnecPortal,
        @Query() query: OnecInvoiceListQueryDto,
    ): Promise<OnecInvoiceListDto> {
        const window = resolvePage(query, ONEC_LIST_PAGE);
        const slice = await this.invoices.list(
            portal.portalId,
            toInvoiceFilter(query),
            window,
        );
        return pageResult(slice, window, toOnecInvoiceDto);
    }

    @ApiOperation({
        summary: 'Детализация версии счёта: состав и GUID 1С',
        description: [
            'Полный состав конкретной версии счёта по её id (invoice.id из операции оплаты или из списка).',
            '',
            'snapshot — замороженный состав на момент выдачи: строки набора с ценами, количеством, мерой и скидкой, комплект, поставка, договор, получатель, менеджер, срок оплаты, наполнение. Пересборка счёта его не меняет: у новой версии свой id и свой снимок. У счетов, выданных до 14.12, снимка нет.',
            '',
            'allocations — какие платежи 1С и сколько положили на счёт; снятые доли (отмена, перепроведение, ручная отвязка) помечены active = false.',
            '',
            'onec — счёт на языке 1С: GUID элементов справочников (организация, комплект, носитель, размещение, доставка, периодичность, вид договора, менеджер, блоки) по соответствиям, заполненным в админке. Где соответствия нет — null, а в unmapped написано, чего не хватает. Создавать документы в 1С стоит, когда unmapped пуст.',
            '',
            'Перед созданием документа в 1С сверьте сумму и ИНН с платежом: при расхождении документ не создавайте, напишите ошибку в монитор обмена.',
        ].join('\n'),
    })
    @ApiOkResponse({ type: OnecInvoiceDetailDto })
    @ApiNotFoundResponse({ description: 'Счёта с таким id у портала нет' })
    @Get('invoices/:id')
    async detail(
        @CurrentOnecPortal() portal: OnecPortal,
        @Param('id', new ParseUUIDPipe()) id: string,
    ): Promise<OnecInvoiceDetailDto> {
        const invoice = await this.invoices.findById(id);
        if (!invoice || invoice.portalId !== portal.portalId) {
            throw new NotFoundException(`Счёт ${id} не найден`);
        }
        const [allocations, onec] = await Promise.all([
            this.invoices.findAllocations(invoice.id),
            this.catalog.resolveInvoice(invoice),
        ]);
        return toOnecInvoiceDetailDto(invoice, allocations, onec);
    }
}
