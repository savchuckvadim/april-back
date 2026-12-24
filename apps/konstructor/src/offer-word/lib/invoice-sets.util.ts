import type { InvoiceBuildRequest } from '../types/invoice-build-request.type';
import type { InvoiceSetKind } from '../types/invoice-set.types';

/** Набор, по которому будет выпущен счёт. */
export interface InvoiceSetSlot {
    setKind: InvoiceSetKind;
    /** Индекс в `sets.general` или `sets.alternative` — по `setKind`. */
    setIndex: number;
}

/**
 * Какие наборы получат счета и в каком порядке: все общие наборы, если
 * просят общий счёт, затем наборы для сравнения, если просят счёт на каждый
 * и такие наборы есть. Один набор — один счёт. Порядок задаёт номера: первый
 * счёт N, следующие N-1, N-2…
 *
 * Общая точка сборки счёта (Word и PDF) и планирования номеров перед
 * сборкой: номер, проверенный по журналу, совпадает с напечатанным.
 */
export const selectInvoiceSets = (
    dto: Pick<InvoiceBuildRequest, 'sets' | 'invoice' | 'alternativeIndexes'>,
): InvoiceSetSlot[] => {
    const slots: InvoiceSetSlot[] = [];
    if (dto.invoice?.needGeneralInvoice) {
        (dto.sets.general ?? []).forEach((_set, setIndex) =>
            slots.push({ setKind: 'general', setIndex }),
        );
    }
    const alternative = dto.sets.alternative ?? [];
    if (dto.invoice?.needManyInvoices && alternative.length > 0) {
        const only = dto.alternativeIndexes
            ? new Set(dto.alternativeIndexes)
            : null;
        alternative.forEach((_set, setIndex) => {
            if (only && !only.has(setIndex)) return;
            slots.push({ setKind: 'alternative', setIndex });
        });
    }
    return slots;
};
