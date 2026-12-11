import {
    BIC_LENGTH,
    INN_LENGTHS,
    KPP_LENGTH,
    OGRN_LENGTHS,
} from './dadata.constants';
import { DadataValidationError } from './dadata.errors';

const digitsOnly = (value: string, lengths: readonly number[]): boolean =>
    /^\d+$/.test(value) && lengths.includes(value.length);

/** Убирает пробелы по краям и внутри («77 07 083893» → «7707083893»). */
export const normalizeDigits = (value: string): string =>
    String(value ?? '').replace(/\s+/g, '');

export function assertInn(value: string): string {
    const inn = normalizeDigits(value);
    if (!digitsOnly(inn, INN_LENGTHS)) {
        throw new DadataValidationError(
            'ИНН должен состоять из 10 или 12 цифр',
        );
    }
    return inn;
}

export function assertOgrn(value: string): string {
    const ogrn = normalizeDigits(value);
    if (!digitsOnly(ogrn, OGRN_LENGTHS)) {
        throw new DadataValidationError(
            'ОГРН должен состоять из 13 цифр, ОГРНИП — из 15',
        );
    }
    return ogrn;
}

export function assertBic(value: string): string {
    const bic = normalizeDigits(value);
    if (!digitsOnly(bic, [BIC_LENGTH])) {
        throw new DadataValidationError('БИК должен состоять из 9 цифр');
    }
    return bic;
}

export function assertKpp(value: string): string {
    const kpp = normalizeDigits(value);
    if (!digitsOnly(kpp, [KPP_LENGTH])) {
        throw new DadataValidationError('КПП должен состоять из 9 цифр');
    }
    return kpp;
}
