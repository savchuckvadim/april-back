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
    /** Собранное из смарта и заявки: не перетирается. */
    alreadySet: Partial<IBXDeal>;
}

/**
 * Значения следующего периода, под которые на смарте портала нет полей:
 * конструктор хранит их в слепке периода. Без этого «Период в подарок»
 * терялся: в форме заполнен, в новой сделке пусто (gsr, 31.12.2026). Поле
 * установили позже, чем ввели значение, — оно пустое, а значение всё ещё в
 * слепке, и на экране менеджер видит его. Стёртое менеджером конструктор
 * убирает и из слепка.
 */
export const buildKeptPeriodValues = ({
    rows,
    portalDeal,
    alreadySet,
}: KeptPeriodInput): Partial<IBXDeal> => {
    const values: Record<string, string> = {};
    for (const [code, value] of Object.entries(
        readSnapshotContractFields(rows),
    )) {
        const field = portalDeal.bitrixfields.find(item => item.code === code);
        const key = field && `UF_CRM_${field.bitrixId}`;
        if (key && isEmpty((alreadySet as Record<string, unknown>)[key])) {
            values[key] = value;
        }
    }
    return values as Partial<IBXDeal>;
};
