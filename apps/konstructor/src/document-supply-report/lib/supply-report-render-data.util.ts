import type { SupplyReportTemplateData } from '../services/data/supply-report-data.service';

/** Домены, у которых в документ добавляется блок реквизитов клиента. */
export const DOMAINS_WITH_CLIENT_RQ = [
    'april-dev.bitrix24.ru',
    'april-garant.bitrix24.ru',
];

/** Адреса собираются «поле, поле, » — запятая на конце не нужна. */
const ADDRESS_KEYS = [
    'client_company_registred_address',
    'client_company_primary_address',
];

/**
 * Хвостовые пробелы и переводы строк. Значения сделки и формы приходят с
 * `\n` на конце (так их ждали шаблоны PhpWord), а в Word и PDF лишний перевод
 * строки в конце ячейки рисует пустую строку.
 */
const trimTail = (text: string): string => text.replace(/\s+$/u, '');

const cleanValue = (value: unknown, key?: string): unknown => {
    if (typeof value === 'string') {
        const trimmed = trimTail(value);
        return key && ADDRESS_KEYS.includes(key)
            ? trimmed.replace(/,+$/u, '')
            : trimmed;
    }
    if (Array.isArray(value)) {
        return value.map(item => cleanValue(item));
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([name, item]) => [
                name,
                cleanValue(item, name),
            ]),
        );
    }
    return value;
};

/**
 * Плоский набор данных отчёта: ключи компании, сделки и формы отчёта лежат
 * в корне — в Word-шаблоне это теги по коду поля ({sale_date},
 * {supply_information}, …), в PDF из них собираются те же разделы.
 *
 * Один набор на оба формата: Word и PDF не могут разойтись в данных.
 * Хвостовые переводы строк в значениях срезаются (`cleanValue`).
 */
export const buildSupplyReportRenderData = (
    data: SupplyReportTemplateData,
    domain: string,
): Record<string, unknown> => {
    const withRq = DOMAINS_WITH_CLIENT_RQ.includes(domain);

    const raw: Record<string, unknown> = {
        client_company_name: data.client_company_name || '',
        client_inn: data.client_inn || '',
        client_company_registred_address:
            data.client_company_registred_address || '',
        client_company_primary_address:
            data.client_company_primary_address || '',
        region: data.region || '',
        contract_type: data.contract_type || '',
        provider_fullname: data.provider_fullname || '',
        bx_deal: data.bx_deal || '',
        total_sum: data.total_sum || 0,
        prepayment_sum: data.prepayment_sum || 0,
        prepayment_quantity: data.prepayment_quantity || 0,
        contract_start: data.contract_start || '',
        contract_end: data.contract_end || '',
        present_period: data.present_period || '',
        garant_client_assigned_name: data.garant_client_assigned_name || '',
        garant_client_assigned_phone: data.garant_client_assigned_phone || '',
        email_garant: data.email_garant || '',

        complect_fields_left: data.complect_fields_left || '',
        complect_fields_right: data.complect_fields_right || '',
        complect_lt_left: data.complect_lt_left || '',
        complect_lt_right: data.complect_lt_right || '',
        complect_pk: data.complect_pk || '',

        client_rq: withRq ? (data.client_rq ?? '') : '',
        // пустой массив схлопывает блок {#client_rq_block}…{/client_rq_block}
        client_rq_block:
            withRq && data.client_rq ? [{ client_rq: data.client_rq }] : [],

        productRows: data.productRows ?? [],
        contacts: data.contacts ?? [],
        complects: data.complects ?? [],

        ...(data.totalData ?? {}),
        ...(data.companyItems ?? {}),
        ...(data.dealItems ?? {}),
        ...(data.supplyReportItems ?? {}),
    };

    return cleanValue(raw) as Record<string, unknown>;
};
