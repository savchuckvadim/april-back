import type { InvoiceBuildRequest } from '@app/konstructor/offer-word/types/invoice-build-request.type';
import type { KonstructorInvoiceGenerateDto } from '../dto/invoice-generate.dto';

/**
 * Узкий запрос сборки счёта из тела ручки «только счёт». `userId` — автор
 * из сессии: от его имени файл ложится в хранилище и ссылку выдаёт сервер.
 * `variantSmartId` — вариант, уже проверенный на принадлежность сделке (или
 * null: вариант не используется).
 */
export const toInvoiceBuildRequest = (
    dto: KonstructorInvoiceGenerateDto,
    userId: number,
    variantSmartId: number | null,
): InvoiceBuildRequest => ({
    domain: dto.domain,
    userId,
    providerId: dto.providerId,
    clientType: dto.clientType,
    supply: dto.supply,
    recipient: dto.recipient,
    contractType: dto.contractType,
    contract: dto.contract,
    sets: dto.sets,
    // у ручки «только счёт» презентаций нет
    invoice: { ...dto.invoice, isByPresentationInvoices: false },
    manager: dto.manager,
    complect: dto.complect,
    variantSmartId,
    ...(dto.alternativeIndexes
        ? { alternativeIndexes: dto.alternativeIndexes }
        : {}),
    ...(dto.invoiceTemplateId
        ? { invoiceTemplateId: dto.invoiceTemplateId }
        : {}),
});
