import { EnumOrkFieldCode } from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { OrkFieldResolver } from './ork-field.resolver';

/** Строка списка «ОРК История», как её отдаёт Битрикс. */
export type OrkHistoryRow = Record<string, unknown>;

/** Приставка сущности в привязках CRM: компания, контакт, сделка. */
export type CrmLinkPrefix = 'CO' | 'C' | 'D';

/** Читает значения строки «ОРК История» по кодам полей, без `PROPERTY_…`. */
export class OrkHistoryRowReader {
    constructor(private readonly resolver: OrkFieldResolver) {}

    /** Значение поля; Битрикс отдаёт его как есть или в виде `{ id: значение }`. */
    value(row: OrkHistoryRow, code: EnumOrkFieldCode): string | undefined {
        const camelId = this.resolver.camelId(code);
        if (!camelId) return undefined;
        const raw = row[camelId];
        if (typeof raw === 'object' && raw !== null) {
            return this.scalar(Object.values(raw)[0]);
        }
        return this.scalar(raw);
    }

    /** Выбран ли в поле-списке вариант с этим кодом. */
    is(row: OrkHistoryRow, code: EnumOrkFieldCode, itemCode: string): boolean {
        const value = this.value(row, code);
        const bitrixId = this.resolver.itemBitrixId(code, itemCode);
        return (
            value !== undefined &&
            bitrixId !== undefined &&
            value === String(bitrixId)
        );
    }

    /** ID сущности CRM из поля привязки: `C_12` или `12` → 12. */
    crmId(
        row: OrkHistoryRow,
        code: EnumOrkFieldCode,
        prefix: CrmLinkPrefix,
    ): number | null {
        const value = this.value(row, code) ?? '';
        const id = Number(value.replace(new RegExp(`^${prefix}_`), ''));
        return Number.isInteger(id) && id > 0 ? id : null;
    }

    private scalar(raw: unknown): string | undefined {
        if (typeof raw === 'string') return raw;
        return typeof raw === 'number' || typeof raw === 'boolean'
            ? String(raw)
            : undefined;
    }
}
