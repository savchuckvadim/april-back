import type {
    PbxSalesKonstructorFieldAppType,
    PbxSalesKonstructorFieldCode,
} from '@lib/portal-lib/pbx-domain/field/type/sales/konstructor/pbx-sales-konstructor-field.type';
import type { DealSendFieldDto } from '../dto/deal-send.dto';

/**
 * Поля СДЕЛКИ, которые конструктор больше не пишет (решение владельца
 * 17.12.2026): договор новый конструктор собирает из базы, а не из полей
 * сделки, а длинные значения переполняли строку сделки в Битриксе.
 *
 * garantservisvoronezh, сделка 143623: «Примечание» (2,4 КБ), «Примечание 3»
 * (0,7 КБ) и списки состава комплекта занимали в строке место, и отчёт
 * «Звонков» с анкетой презентации упирался в лимит — Битрикс отвечал «SQL
 * query error» и откатывал отчёт целиком. Каждое длинное текстовое поле
 * стоит в строке ~768 байт, сколько бы текста в нём ни было.
 *
 * Остаются: комплект (`complect_name` читают отчёт ОРК, поставка и
 * event-service), вид поставки, тип и срок договора, короткие реквизиты
 * поставки. В элемент смарта (сервисный отдел) поля по-прежнему пишутся —
 * фильтр только для сделки. Уже записанные значения в сделках не трогаются.
 */
export const DEAL_RETIRED_FIELDS: ReadonlyArray<{
    code: PbxSalesKonstructorFieldCode;
    /** null — поле с этим кодом одно, appType не важен. */
    appType: PbxSalesKonstructorFieldAppType | null;
}> = [
    { code: 'note', appType: null },
    { code: 'note_3', appType: null },
    // Состав комплекта — списки названий блоков.
    ...(
        [
            'npa',
            'la',
            'c',
            'sp',
            'er',
            'per',
            'erinpac',
            'lt',
            'plt',
            'ltinpac',
            'free_blocks',
            'star',
        ] as const
    ).map(code => ({ code, appType: null })),
    // У `consalting` два поля: список «Consalting» (update) снимается,
    // «Правовой Консалтинг» (product) остаётся.
    { code: 'consalting', appType: 'update' },
];

const isRetired = (field: DealSendFieldDto): boolean =>
    DEAL_RETIRED_FIELDS.some(
        retired =>
            retired.code === field.code &&
            (retired.appType === null ||
                retired.appType === (field.appType ?? 'product')),
    );

/** Поля для записи в сделку — без снятых с записи. */
export const withoutRetiredDealFields = (
    fields: DealSendFieldDto[],
): DealSendFieldDto[] => fields.filter(field => !isRetired(field));
