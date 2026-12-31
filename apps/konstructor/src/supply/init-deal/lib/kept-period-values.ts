import type { IBXDeal } from '@lib/bitrix';
import type { IPDeal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { readSnapshotContractFields } from '../../../modules/inner-deal/lib/snapshot-contract-fields.util';

const isEmpty = (value: unknown): boolean =>
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0);

export interface KeptPeriodInput {
    /** Слепок следующего периода, колонка `rows`. */
    rows: string | null | undefined;
    portalDeal: IPDeal;
    /** Коды полей смарта: пустое поле смарта означает, что значение стёрли. */
    smartCodes: readonly string[];
    /** Собранное из смарта и заявки: не перетирается. */
    alreadySet: Partial<IBXDeal>;
}

/**
 * Значения следующего периода, под которые на смарте портала нет полей:
 * конструктор хранит их в слепке периода. Без этого «Период в подарок»
 * терялся: в форме заполнен, в новой сделке пусто (gsr, 31.12.2026).
 */
export const buildKeptPeriodValues = ({
    rows,
    portalDeal,
    smartCodes,
    alreadySet,
}: KeptPeriodInput): Partial<IBXDeal> => {
    const values: Record<string, string> = {};
    for (const [code, value] of Object.entries(
        readSnapshotContractFields(rows),
    )) {
        if (smartCodes.includes(code)) continue;
        const field = portalDeal.bitrixfields.find(item => item.code === code);
        const key = field && `UF_CRM_${field.bitrixId}`;
        if (key && isEmpty((alreadySet as Record<string, unknown>)[key])) {
            values[key] = value;
        }
    }
    return values as Partial<IBXDeal>;
};
