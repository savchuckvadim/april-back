import {
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import {
    IssuedInvoice,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    KonstructorInvoiceActionDto,
    KonstructorInvoiceItemDto,
    KonstructorInvoiceListDto,
    KonstructorInvoiceListResponseDto,
    KonstructorInvoiceRemoveResponseDto,
} from '../dto/invoice-api.dto';
import { toInvoiceItem } from '../lib/to-invoice-item';

const JOURNAL_DISABLED =
    'Журнал счетов на портале выключен: настройка конструктора «Счета в конструкторе: журнал и вкладка»';

const INVOICE_NOT_FOUND = 'Счёт не найден в этой сделке';

/**
 * Автор действия из сессии портала (`request.user.bitrixUserId`), а не из
 * тела: целое положительное число или null.
 */
const userIdOf = (value: string | undefined): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * Вкладка «Счета» конструктора: список счетов сделки и действия над ними.
 * Логика журнала (правила действий, Диск, таймлайн) живёт в
 * `KonstructorInvoiceService`; здесь проверяются портал и сделка счёта и
 * собирается ответ.
 */
@Injectable()
export class KonstructorInvoiceApiUseCase {
    constructor(private readonly invoices: KonstructorInvoiceService) {}

    /** Журнал выключен на портале — пустой список, без ошибки. */
    async list(
        dto: KonstructorInvoiceListDto,
    ): Promise<KonstructorInvoiceListResponseDto> {
        if (!(await this.invoices.isEnabled(dto.domain))) {
            return { items: [] };
        }
        const portalId = await this.invoices.findPortalId(dto.domain);
        if (!portalId) {
            return { items: [] };
        }
        const found = await this.invoices.findByDeal(
            portalId,
            dto.dealId,
            dto.variantSmartId,
        );
        return {
            items: found.map(({ invoice, actions }) =>
                toInvoiceItem(invoice, actions),
            ),
        };
    }

    async cancel(
        id: string,
        dto: KonstructorInvoiceActionDto,
        actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceItemDto> {
        await this.ownedInvoice(id, dto);
        const invoice = await this.invoices.cancel(id, userIdOf(actorUserId));
        return this.toItem(invoice);
    }

    async restore(
        id: string,
        dto: KonstructorInvoiceActionDto,
        actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceItemDto> {
        await this.ownedInvoice(id, dto);
        const invoice = await this.invoices.restore(id, userIdOf(actorUserId));
        return this.toItem(invoice);
    }

    async remove(
        id: string,
        dto: KonstructorInvoiceActionDto,
        actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceRemoveResponseDto> {
        await this.ownedInvoice(id, dto);
        await this.invoices.remove(id, userIdOf(actorUserId));
        return { removed: true };
    }

    private async toItem(
        invoice: IssuedInvoice,
    ): Promise<KonstructorInvoiceItemDto> {
        return toInvoiceItem(invoice, await this.invoices.actionsOf(invoice));
    }

    /**
     * Действие разрешено, если журнал на портале включён, а счёт принадлежит
     * порталу домена и сделке из запроса (иначе 404: чужой счёт не выдаём).
     */
    private async ownedInvoice(
        id: string,
        dto: KonstructorInvoiceActionDto,
    ): Promise<IssuedInvoice> {
        if (!(await this.invoices.isEnabled(dto.domain))) {
            throw new ForbiddenException(JOURNAL_DISABLED);
        }
        const [invoice, portalId] = await Promise.all([
            this.invoices.findById(id),
            this.invoices.findPortalId(dto.domain),
        ]);
        if (
            !invoice ||
            !portalId ||
            invoice.portalId !== portalId ||
            invoice.dealId !== dto.dealId
        ) {
            throw new NotFoundException(INVOICE_NOT_FOUND);
        }
        return invoice;
    }
}
