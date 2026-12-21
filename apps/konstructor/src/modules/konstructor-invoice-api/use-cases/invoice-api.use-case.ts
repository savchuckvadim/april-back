import {
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import {
    IssuedInvoice,
    KonstructorInvoiceService,
    payLinkStillWorks,
} from '@app/konstructor/modules/konstructor-invoice';
import { InvoicePayLinkViewService } from '../../invoice-pay-link';
import {
    KonstructorInvoiceActionDto,
    KonstructorInvoiceCancelResponseDto,
    KonstructorInvoiceItemDto,
    KonstructorInvoiceListDto,
    KonstructorInvoiceListResponseDto,
    KonstructorInvoiceRemoveResponseDto,
} from '../dto/invoice-api.dto';
import { positiveUserId } from '../lib/positive-user-id';
import { toInvoiceItem } from '../lib/to-invoice-item';

const JOURNAL_DISABLED =
    'Журнал счетов на портале выключен: настройка конструктора «Счета в конструкторе: журнал и вкладка»';

const INVOICE_NOT_FOUND = 'Счёт не найден в этой сделке';

/**
 * Вкладка «Счета» конструктора: список счетов сделки и действия над ними.
 * Логика журнала (правила действий, Диск, таймлайн) живёт в
 * `KonstructorInvoiceService`; здесь проверяются портал и сделка счёта и
 * собирается ответ.
 */
@Injectable()
export class KonstructorInvoiceApiUseCase {
    constructor(
        private readonly invoices: KonstructorInvoiceService,
        private readonly payLinks: InvoicePayLinkViewService,
    ) {}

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
        // ссылки на оплату всех счетов списка одним запросом
        const states = await this.payLinks.describe(
            dto.domain,
            found.map(({ invoice }) => invoice),
        );
        return {
            items: found.map(({ invoice, actions }) =>
                toInvoiceItem(invoice, actions, states.get(invoice.id)),
            ),
        };
    }

    async cancel(
        id: string,
        dto: KonstructorInvoiceActionDto,
        actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceCancelResponseDto> {
        await this.ownedInvoice(id, dto);
        const invoice = await this.invoices.cancel(
            id,
            positiveUserId(actorUserId),
        );
        const warnings = (await this.invoices.payLinkedIds([id])).has(id)
            ? [payLinkStillWorks(invoice.number)]
            : [];
        return { ...(await this.toItem(invoice, dto.domain)), warnings };
    }

    async restore(
        id: string,
        dto: KonstructorInvoiceActionDto,
        actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceItemDto> {
        await this.ownedInvoice(id, dto);
        const invoice = await this.invoices.restore(
            id,
            positiveUserId(actorUserId),
        );
        return this.toItem(invoice, dto.domain);
    }

    async remove(
        id: string,
        dto: KonstructorInvoiceActionDto,
        actorUserId: string | undefined,
    ): Promise<KonstructorInvoiceRemoveResponseDto> {
        await this.ownedInvoice(id, dto);
        await this.invoices.remove(id, positiveUserId(actorUserId));
        return { removed: true };
    }

    private async toItem(
        invoice: IssuedInvoice,
        domain: string,
    ): Promise<KonstructorInvoiceItemDto> {
        const [actions, states] = await Promise.all([
            this.invoices.actionsOf(invoice),
            this.payLinks.describe(domain, [invoice]),
        ]);
        return toInvoiceItem(invoice, actions, states.get(invoice.id));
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
