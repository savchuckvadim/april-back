import { UserInputException } from '@lib/core/filters/user-input.exception';
import { isValidInn } from '@lib/portal-lib/pbx-duplicate/lib/normalize.util';
import { isValidOgrn } from './ogrn-checksum';
import {
    REQUISITES_ERROR_CODES,
    REQUISITES_MESSAGES,
} from './requisites-lookup.const';

/** КПП: как в библиотеке dadata, регистр нормализуется. */
const KPP_FORMAT = /^\d{4}[\dA-Z]{2}\d{3}$/;
const INN_FORMAT = /^(\d{10}|\d{12})$/;
const OGRN_FORMAT = /^(\d{13}|\d{15})$/;
const BIC_FORMAT = /^\d{9}$/;

const badInput = (message: string): UserInputException =>
    new UserInputException(message, {
        code: REQUISITES_ERROR_CODES.invalidInput,
    });

const clean = (value: string | undefined): string =>
    (value ?? '').replace(/\s+/g, '');

/** Нормализованный запрос организации: по ИНН (с КПП) либо по ОГРН. */
export type PartyQuery =
    | { by: 'inn'; inn: string; kpp?: string }
    | { by: 'ogrn'; ogrn: string };

/** Пустое значение и неверный формат: ошибка ввода с русским текстом. Заданы оба: ищем по ИНН. */
export function parsePartyQuery(dto: {
    inn?: string;
    ogrn?: string;
    kpp?: string;
}): PartyQuery {
    const inn = clean(dto.inn);
    const ogrn = clean(dto.ogrn);
    if (!inn && !ogrn) throw badInput(REQUISITES_MESSAGES.needInnOrOgrn);
    if (inn) {
        if (!INN_FORMAT.test(inn)) throw badInput(REQUISITES_MESSAGES.badInn);
        if (!isValidInn(inn)) throw badInput(REQUISITES_MESSAGES.badInnSum);
        const kpp = clean(dto.kpp).toUpperCase();
        if (kpp && !KPP_FORMAT.test(kpp)) {
            throw badInput(REQUISITES_MESSAGES.badKpp);
        }
        return { by: 'inn', inn, ...(kpp ? { kpp } : {}) };
    }
    if (!OGRN_FORMAT.test(ogrn)) throw badInput(REQUISITES_MESSAGES.badOgrn);
    if (!isValidOgrn(ogrn)) throw badInput(REQUISITES_MESSAGES.badOgrnSum);
    return { by: 'ogrn', ogrn };
}

export function parseBic(value: string | undefined): string {
    const bic = clean(value);
    if (!bic) throw badInput(REQUISITES_MESSAGES.needBic);
    if (!BIC_FORMAT.test(bic)) throw badInput(REQUISITES_MESSAGES.badBic);
    return bic;
}
