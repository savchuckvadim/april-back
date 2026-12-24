import type { SalesDocumentSource } from '@app/konstructor/modules/sales-document-flow/lib/sales-document-source';
import type { IPreparedDocument } from '@app/konstructor/offer-word/interface/document.interface';
import type { InvoiceBuildRequest } from '@app/konstructor/offer-word/types/invoice-build-request.type';

/**
 * Документы счёта для потока продаж: по общему набору на каждый собранный
 * счёт. Набор берётся по метке счёта (`setKind`, `setIndex`) из подготовленного
 * запроса: невыставленные наборы в событие не попадают, счёт на набор для
 * сравнения даёт сумму и строки этого набора. Итог набора (первая
 * строка `total`) задаёт сумму события, строки набора идут товарными
 * строками сделки презентации.
 */
export const invoiceSalesSources = (
    request: Pick<InvoiceBuildRequest, 'supply' | 'sets'>,
    documents: readonly IPreparedDocument[],
): SalesDocumentSource[] =>
    documents.flatMap(document => {
        const meta = document.invoice;
        const set = meta ? request.sets?.[meta.setKind]?.[meta.setIndex] : null;
        if (!set) return [];
        return [
            {
                supply: request.supply,
                total: set.total?.[0] ?? null,
                // набор для сравнения тоже идёт как «общий» набор источника:
                // строки берутся из него
                sets: { general: [set] },
            },
        ];
    });
