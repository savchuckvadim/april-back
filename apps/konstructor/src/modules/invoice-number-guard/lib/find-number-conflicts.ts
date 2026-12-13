import {
    describeIssuedInvoice,
    fingerprintInvoice,
    fingerprintOf,
    IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import { formatInvoiceNumber } from '@app/konstructor/offer-word/lib/invoice-number.util';
import type { PlannedInvoice } from '@app/konstructor/offer-word/lib/invoice-plan.util';

/** Номер счёта генерации уже выдан с другим составом. */
export interface InvoiceNumberConflict {
    readonly number: string;
    /** Состав, который генерация хочет напечатать под этим номером. */
    readonly planned: string;
    /** Что уже выдано под этим номером (последняя версия). */
    readonly issued: string;
}

/** Все версии номера в журнале (у реквизитов поставщика). */
export type VersionsOfNumber = (number: string) => Promise<IssuedInvoice[]>;

/**
 * Какие номера генерации заняты счетами с другим составом. Номер свободен,
 * если версий нет или среди них есть версия с тем же отпечатком (повтор
 * того же счёта). Номера считаются от базового так же, как в сборке:
 * \`formatInvoiceNumber(base, position)\`.
 */
export const findNumberConflicts = async (
    base: string,
    planned: readonly PlannedInvoice[],
    versionsOf: VersionsOfNumber,
): Promise<InvoiceNumberConflict[]> => {
    const conflicts: InvoiceNumberConflict[] = [];
    for (const { position, meta } of planned) {
        const number = formatInvoiceNumber(base, position);
        const versions = await versionsOf(number);
        if (!versions.length) {
            continue;
        }
        const fingerprint = fingerprintInvoice(meta);
        if (versions.some(version => fingerprintOf(version) === fingerprint)) {
            continue;
        }
        conflicts.push({
            number,
            planned: describeIssuedInvoice({ ...meta, number }),
            issued: describeIssuedInvoice(versions[0]),
        });
    }
    return conflicts;
};
