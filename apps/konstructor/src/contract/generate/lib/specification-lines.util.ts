import { FormFieldDto } from '@app/konstructor/document-generate/dto/form-field/form-field.dto';
import { isLtSpecificationCode } from '@app/konstructor/document-generate/lib/specification-lt.util';

/** Строка спецификации: из неё плоский разбор читает только код и значение. */
export interface SpecificationLine {
    code: string;
    value: FormFieldDto['value'];
}

/** Плоские поля спецификации одного набора строк (один Гарант или весь вариант). */
export interface FlatSpecification {
    complect_name: string;
    infoblocks: string;
    specification_services: string;
    legal_techs: string;
    supply_contract: string;
    supply_comment_1: string;
    logins_quantity: string;
    lic_long: string;
    contract_internet_email: string;
    specification_email_comment: string;
    specification_pk: string;
    specification_pk_comment1: string;
    specification_pk_comment: string;
    specification_distributive: string;
    specification_distributive_comment: string;
    specification_dway: string;
    specification_dway_comment: string;
}

/** Текст значения строки: строка как есть, число цифрами; пустое и объект — пустая строка. */
const textOf = (value: SpecificationLine['value']): string => {
    if (typeof value === 'string') return value;
    return typeof value === 'number' ? String(value) : '';
};

/** Прочерк под ручное заполнение email интернет-версии. */
const INTERNET_EMAIL_BLANK =
    '_____________________________________________________';

/**
 * Плоский разбор строк спецификации по `code`. Одно и то же правило читает
 * спецификацию из запроса и собирает блоки Гарантов из их разделов
 * наполнения: форматирование полей у договора одно.
 */
export const parseSpecificationLines = (
    domain: string,
    items: readonly SpecificationLine[],
): FlatSpecification => {
    let infoblocks = '';
    let lt = '';
    let supplyContract = '';
    let licLong = '';
    let loginsQuantity = '';
    const contractInternetEmail = INTERNET_EMAIL_BLANK;
    let supplyComment = '';
    let specification_pk = '';
    let specification_pk_comment1 = '';
    let specification_pk_comment = '';
    let complect_name = '';
    let specification_email_comment = '';
    let specification_services = '';
    let specification_distributive = '';
    let specification_distributive_comment = '';
    let specification_dway = '';
    let specification_dway_comment = '';

    for (const value of items) {
        if (domain === 'april-garant.bitrix24.ru') {
            if (
                value.code === 'specification_ibig' ||
                value.code === 'specification_ismall'
            ) {
                infoblocks += `${textOf(value.value)}\n`;
            }
        } else {
            if (value.code === 'specification_iblocks') {
                infoblocks += `${textOf(value.value)}\n`;
            }
        }

        if (value.code === 'complect_name') {
            complect_name =
                domain !== 'gsr.bitrix24.ru'
                    ? `\n${textOf(value.value)}\n`
                    : (value.value as string);
        }

        if (
            [
                'specification_ers',
                'specification_ers_packets',
                'specification_ers_in_packets',
                'specification_ifree',
            ].includes(value.code)
        ) {
            infoblocks += `${textOf(value.value)}\n`;
        }

        if (value.code === 'specification_services') {
            specification_services += `${textOf(value.value)}\n`;
        }

        // бесплатный пакет, его состав, затем каждый платный пакет со своим составом
        if (isLtSpecificationCode(value.code)) {
            const text =
                typeof value.value === 'string' ? value.value.trim() : '';
            if (text) lt += `\n${text}\n`;
        }

        if (value.code === 'specification_supply') {
            supplyContract += `${textOf(value.value)}\n`;
        }

        if (value.code === 'specification_supply_comment') {
            supplyComment += `${textOf(value.value)}\n`;
        }

        if (value.code === 'lic_long') {
            licLong = value.value as string;
        }

        if (value.code === 'specification_supply_quantity') {
            loginsQuantity = value.value as string;
        }

        if (value.code === 'specification_pk') {
            specification_pk = 'Правовая поддержка: ' + textOf(value.value);
        }

        if (value.code === 'specification_pk_comment1') {
            specification_pk_comment1 = value.value as string;
        }

        if (value.code === 'specification_pk_comment') {
            specification_pk_comment = value.value as string;
        }

        if (value.code === 'specification_email_comment') {
            specification_email_comment = value.value as string;
        }

        if (value.code === 'specification_distributive') {
            specification_distributive = value.value as string;
        }

        if (value.code === 'specification_distributive_comment') {
            specification_distributive_comment = value.value as string;
        }

        if (value.code === 'specification_dway') {
            specification_dway = value.value as string;
        }

        if (value.code === 'specification_dway_comment') {
            specification_dway_comment = value.value as string;
        }
    }

    return {
        complect_name,
        infoblocks,
        specification_services,
        legal_techs: lt,
        supply_contract: supplyContract,
        supply_comment_1: supplyComment,
        logins_quantity: loginsQuantity,
        lic_long: licLong,
        contract_internet_email: contractInternetEmail,
        specification_email_comment,
        specification_pk,
        specification_pk_comment1,
        specification_pk_comment,
        specification_distributive,
        specification_distributive_comment,
        specification_dway,
        specification_dway_comment,
    };
};
