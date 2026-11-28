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
        rows: SupplyReportPdfProductRow[];
        totals: SupplyReportPdfTotal[];
    };
    content: {
        title: string;
        legalSupport: SupplyReportPdfField;
        fields: SupplyReportPdfColumns;
        /** LT-сервисы; обе колонки пусты — блока нет. */
        legalTech: SupplyReportPdfColumns;
    };
    contacts: {
        title: string;
        /** Подписи уже в значениях: «Контактное лицо по Гаранту: …». */
        lines: string[];
        rows: SupplyReportPdfContact[];
    };
    notes: { title: string; text: string };
}
