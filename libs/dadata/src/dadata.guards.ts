import { DADATA_ORG_TYPES } from './dadata.constants';
import type { DadataBankData, DadataPartyData } from './dadata.types';

/** Непустая строка. */
const isFilledString = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== '';

/** Объект (не null, не массив). */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const ORG_TYPES: readonly unknown[] = Object.values(DADATA_ORG_TYPES);

/** Запись организации годна к маппингу: есть ИНН и известный тип. */
export const isPartyData = (value: unknown): value is DadataPartyData =>
    isRecord(value) &&
    isFilledString(value.inn) &&
    ORG_TYPES.includes(value.type);

/** Запись банка годна к маппингу: есть БИК. */
export const isBankData = (value: unknown): value is DadataBankData =>
    isRecord(value) && isFilledString(value.bic);
