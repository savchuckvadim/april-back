/**
 * Модель PDF-отчёта о поставке: разделы в том порядке и с теми полями, что у
 * Word-шаблона (template-builder). Модель плоская и готова к печати: тексты
 * уже собраны, шаблон только рисует. Строится из тех же данных, что и Word
 * (`buildSupplyReportRenderData`).
 */

/** Строка «подпись — значение». */
export interface SupplyReportPdfField {
    /** Подпись; `null` — строка без подписи (подпись уже стоит в значении). */
    label: string | null;
    value: string;
}

export interface SupplyReportPdfSection {
    title: string;
    fields: SupplyReportPdfField[];
}

export interface SupplyReportPdfProductRow {
    number: string;
    name: string;
    /** Вид размещения под названием; пусто — строки нет. */
    supply: string;
    defaultPrice: string;
    price: string;
    quantity: string;
    measure: string;
    sum: string;
}

/** Товары одного варианта. */
export interface SupplyReportPdfProductGroup {
    /** Название варианта; вариант один — подзаголовка в таблице нет. */
    title: string;
    /** Договор, срок и цена месяца под названием. */
    note: string;
    /** Стоимость варианта. */
    sum: string;
    rows: SupplyReportPdfProductRow[];
}

export interface SupplyReportPdfTotal {
    label: string;
    value: string;
    strong: boolean;
}

export interface SupplyReportPdfContact {
    name: string;
    post: string;
    phone: string;
    status: string;
    comment: string;
}

/** Наполнение: две колонки текста. */
export interface SupplyReportPdfColumns {
    left: string;
    right: string;
}

/** «Наполнение»: одного комплекта или всего набора. */
export interface SupplyReportPdfContent {
    title: string;
    legalSupport: SupplyReportPdfField;
    fields: SupplyReportPdfColumns;
    /** LT-сервисы; обе колонки пусты — блока нет. */
    legalTech: SupplyReportPdfColumns;
}

export interface SupplyReportPdfModel {
    /** Код стиля из реестра; неизвестный даёт стиль по умолчанию. */
    styleCode: string;
    title: string;
    /** Название комплекта под заголовком; пусто — строки нет. */
    subtitle: string;
    sale: SupplyReportPdfSection;
    client: SupplyReportPdfSection;
    contract: SupplyReportPdfSection;
    products: {
        title: string;
        groups: SupplyReportPdfProductGroup[];
        totals: SupplyReportPdfTotal[];
    };
    /** По разделу на комплект, когда комплектов или вариантов несколько. */
    contents: SupplyReportPdfContent[];
    contacts: {
        title: string;
        /** Подписи уже в значениях: «Контактное лицо по Гаранту: …». */
        lines: string[];
        rows: SupplyReportPdfContact[];
    };
    notes: { title: string; text: string };
}
