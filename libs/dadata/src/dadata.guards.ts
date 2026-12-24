import type { DadataBankData, DadataPartyData } from './dadata.types';

/** Непустая строка. */
const isFilledString = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== '';

/** Объект (не null, не массив). */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Запись организации годна к маппингу: есть ИНН. Тип может быть любым:
 * неизвестный (DaData добавила новый) mapParty превращает в null.
 */
export const isPartyData = (value: unknown): value is DadataPartyData =>
    isRecord(value) && isFilledString(value.inn);

/** Запись банка годна к маппингу: есть БИК. */
export const isBankData = (value: unknown): value is DadataBankData =>
    isRecord(value) && isFilledString(value.bic);
