import { SALES_DOCUMENT_KIND } from '@lib/queue/constants/sales-document-event-job';
import type { SalesDocumentPublishInput } from '../../../modules/sales-document-flow/services/sales-document-flow.service';
import type { InitSupplyDto } from '../dto/init-supply.dto';

/**
 * Поставка для потока продаж: одно событие на запуск, сколько бы участников
 * ни было. Общее для заявки RPA и облегчённой передачи в сервис.
 */
export const buildSupplySalesFlow = (
    dto: InitSupplyDto,
): SalesDocumentPublishInput => {
    const variants = dto.variants ?? [];
    return {
        salesFlow: dto.salesFlow,
        domain: dto.domain,
        userId: dto.userId,
        companyId: dto.companyId,
        dealId: dto.dealId,
        kinds: [SALES_DOCUMENT_KIND.supply],
        sources: variants.length
            ? variants.map(variant => ({
                  title: variant.title,
                  supply: variant.supply,
                  total: variant.total,
                  rows: variant.rows,
                  sets: variant.sets,
              }))
            : [{ supply: dto.supply, total: dto.total?.[0] }],
    };
};
