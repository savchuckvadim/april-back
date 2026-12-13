import { buildInvoiceMeta } from '@app/konstructor/modules/konstructor-invoice/lib/build-invoice-meta';
import type { PreparedInvoiceMeta } from '../interface/document.interface';
import type { InvoiceBuildRequest } from '../types/invoice-build-request.type';
import { formatInvoiceNumber } from './invoice-number.util';
import { selectInvoiceSets } from './invoice-sets.util';

/**
 * Счёт, который генерация выпустит: место в сквозной нумерации и метка
 * (номер и состав). По метке сторож номеров сверяет номер с журналом до
 * сборки документа.
 */
export interface PlannedInvoice {
    /** Место в нумерации генерации: 0 — номер N, 1 — N-1, 2 — N-2… */
    position: number;
    meta: PreparedInvoiceMeta;
}

/**
 * Счета одного вызова сборки без рендера: те же наборы и номера, что
 * напечатает сборка (\`selectInvoiceSets\` + \`formatInvoiceNumber\`).
 * \`numberOffset\` — сколько счетов генерации уже выпущено прежними вызовами.
 */
export const planInvoiceMetas = (
    dto: InvoiceBuildRequest,
    numberOffset = 0,
): PlannedInvoice[] =>
    selectInvoiceSets(dto).flatMap(({ setKind, setIndex }, index) => {
        const position = numberOffset + index;
        const meta = buildInvoiceMeta(
            dto,
            formatInvoiceNumber(dto.invoice?.invoiceNumber, position),
            setKind,
            setIndex,
        );
        return meta ? [{ position, meta }] : [];
    });
