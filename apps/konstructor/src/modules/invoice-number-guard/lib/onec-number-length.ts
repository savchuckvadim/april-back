import { ONEC_DOCUMENT_NUMBER_MAX_LENGTH } from '@lib/portal-lib/konstructor/document-counter';
import { formatInvoiceNumber } from '@app/konstructor/offer-word/lib/invoice-number.util';
import type { PlannedInvoice } from '@app/konstructor/offer-word/lib/invoice-plan.util';

/**
 * Самый длинный номер счетов генерации от базового: N, N-1, N-2… (как их
 * считает сборка, `formatInvoiceNumber`). Без плана — сам базовый номер.
 */
export const longestPlannedNumber = (
    base: string,
    planned: readonly PlannedInvoice[],
): string =>
    planned.reduce((longest, { position }) => {
        const number = formatInvoiceNumber(base, position);
        return number.length > longest.length ? number : longest;
    }, base);

/**
 * Сколько знаков может занять базовый номер, чтобы все номера счетов
 * генерации (N, N-1, N-2…) уложились в поле номера счёта 1С. Один счёт —
 * 11, до десяти — 9.
 */
export const baseNumberBudget = (planned: readonly PlannedInvoice[]): number =>
    ONEC_DOCUMENT_NUMBER_MAX_LENGTH -
    (longestPlannedNumber('0', planned).length - 1);
