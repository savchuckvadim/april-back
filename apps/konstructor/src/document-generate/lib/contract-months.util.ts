import { ClientTypeEnum } from '../type/client.type';
import { CONTRACT_LTYPE } from '../type/contract.type';

/**
 * Договор услуг бюджетника (Интернет или Проксима). Только у него общая
 * сумма договора = сумма за месяц за единицу × число месяцев действия
 * договора (`contractMonths` из запроса). Количество товара в строках на
 * эту сумму не влияет.
 *
 * Лицензия и абонемент считаются от срока самой лицензии или абонемента
 * (цена единицы за период × количество), коммерческие клиенты и физлица —
 * от количества товара (аванс): их эта проверка не затрагивает.
 */
export const usesContractMonths = (
    clientType: ClientTypeEnum,
    contractType?: CONTRACT_LTYPE,
): boolean =>
    clientType === ClientTypeEnum.ORG_STATE &&
    contractType === CONTRACT_LTYPE.SERVICE;

/** Число месяцев из запроса: целое больше нуля, иначе null. */
export const normalizeContractMonths = (value: unknown): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value > 0
        ? value
        : null;
