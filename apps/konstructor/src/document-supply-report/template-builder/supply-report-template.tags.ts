import PizZip from 'pizzip';

/**
 * Метки прежних шаблонов отчёта о поставке (до редизайна от 28.11.2026), по
 * именам: поле `${name}`, блок и цикл — по имени без `#` и `/`.
 *
 * Список снят с боевых файлов `templates/supply/sales_report.docx` (общий) и
 * `templates/supply/april-garant.bitrix24.ru/sales_report.docx`. Новый шаблон
 * обязан содержать все эти метки: сборка подставляет данные по ним, а
 * шаблоны порталов в БД остаются на старых метках.
 */
export const LEGACY_COMMON_TEMPLATE_TAGS: readonly string[] = [
    'bx_deal',
    'client_call_date',
    'client_company_name',
    'client_company_primary_address',
    'client_inn',
    'client_rq',
    'client_rq_block',
    'complectName',
    'complect_fields_left',
    'complect_fields_right',
    'complect_lt_left',
    'complect_lt_right',
    'complect_pk',
    'complect_sup',
    'contact_comment',
    'contact_name',
    'contact_phone',
    'contact_post',
    'contact_status',
    'contract_end',
    'contract_number',
    'contract_result',
    'contract_start',
    'contract_total_sum',
    'contract_type',
    'email_garant',
    'first_pay_date',
    'garant_client_assigned_name',
    'garant_client_assigned_phone',
    'invoice_number',
    'invoice_result',
    'is_contract_done',
    'is_invoice_done',
    'manager_op',
    'manager_tmc',
    'op_category',
    'op_client_type',
    'op_concurents',
    'op_source_select',
    'prepayment_quantity',
    'present_period',
    'productMeasure',
    'productNumber',
    'productPrice',
    'productPriceDefault',
    'productQuantity',
    'productSum',
    'provider_fullname',
    'region',
    'sale_date',
    'situation_comments',
    'supply_date',
    'supply_information',
    'total_month_sum',
    'total_product_name',
];

/** Метки прежнего портального шаблона april-garant: общий без семи полей. */
export const LEGACY_APRIL_GARANT_TEMPLATE_TAGS: readonly string[] = [
    'bx_deal',
    'client_call_date',
    'client_company_name',
    'client_company_primary_address',
    'client_inn',
    'client_rq',
    'client_rq_block',
    'complectName',
    'complect_fields_left',
    'complect_fields_right',
    'complect_lt_left',
    'complect_lt_right',
    'complect_pk',
    'complect_sup',
    'contact_comment',
    'contact_name',
    'contact_phone',
    'contact_post',
    'contact_status',
    'contract_end',
    'contract_number',
    'contract_result',
    'contract_start',
    'contract_total_sum',
    'contract_type',
    'email_garant',
    'first_pay_date',
    'garant_client_assigned_name',
    'garant_client_assigned_phone',
    'invoice_number',
    'invoice_result',
    'is_contract_done',
    'is_invoice_done',
    'manager_op',
    'prepayment_quantity',
    'present_period',
    'productMeasure',
    'productNumber',
    'productPrice',
    'productPriceDefault',
    'productQuantity',
    'productSum',
    'provider_fullname',
    'sale_date',
    'situation_comments',
    'supply_date',
    'total_month_sum',
    'total_product_name',
];

/** Части docx, где шаблонизатор ищет метки. */
const TEXT_PARTS = /^word\/(?:document|header\d*|footer\d*)\.xml$/;

const TAG_PATTERN = /\$?\{([^}]*)\}/g;

/** Склеивает текст частей docx: теги Word рвёт на фрагменты, склеенный текст цел. */
const readPartsText = (docx: Buffer): string => {
    const zip = new PizZip(docx);
    return zip
        .file(TEXT_PARTS)
        .map(part => part.asText().replace(/<[^>]+>/g, ''))
        .join('\n');
};

/** Имена меток шаблона: без `$`, `{}`, `#`, `/`, по алфавиту, без повторов. */
export const listTemplateTags = (docx: Buffer): string[] => {
    const names = new Set<string>();
    for (const match of readPartsText(docx).matchAll(TAG_PATTERN)) {
        names.add(match[1].replace(/^[#/^]/, '').trim());
    }
    return [...names].sort();
};

/** Видимый текст документа (для проверки собранного отчёта). */
export const readDocumentText = (docx: Buffer): string => {
    const zip = new PizZip(docx);
    const xml = zip.file('word/document.xml')?.asText() ?? '';
    return xml
        .replace(/<w:br\s*\/>/g, '\n')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
};
