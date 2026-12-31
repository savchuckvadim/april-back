import { Injectable } from '@nestjs/common';
import {
    supplyReportSetNote,
    supplyReportSetSum,
} from '../../lib/supply-report-merge.util';
import { buildSupplyReportRenderData } from '../../lib/supply-report-render-data.util';
import type {
    SupplyReportContentData,
    SupplyReportProductRow,
    SupplyReportSetData,
} from '../../lib/supply-report-set.util';
import type { SupplyReportTemplateData } from '../../services/data/supply-report-data.service';
import type {
    SupplyReportPdfContact,
    SupplyReportPdfContent,
    SupplyReportPdfField,
    SupplyReportPdfModel,
    SupplyReportPdfProductGroup,
    SupplyReportPdfProductRow,
    SupplyReportPdfSection,
    SupplyReportPdfTotal,
} from '../model/supply-report-pdf.model';
import { SUPPLY_REPORT_PDF_DEFAULT_STYLE_CODE } from '../style/supply-report-pdf-style.registry';

type RenderData = Record<string, unknown>;

/** Строка с подписью; `optional`: без значения строки нет. */
type FieldFactory = (
    label: string | null,
    key: string,
    optional?: boolean,
) => SupplyReportPdfField[];

/** Значение поля данных отчёта как текст: строка без хвостовых переводов, число строкой. */
const toText = (value: unknown): string => {
    if (typeof value === 'string') return value.trimEnd();
    if (typeof value === 'number') return String(value);
    return '';
};

const asRecords = (value: unknown): RenderData[] =>
    Array.isArray(value)
        ? value.filter(
              (item): item is RenderData =>
                  typeof item === 'object' && item !== null,
          )
        : [];

/**
 * Модель PDF-отчёта о поставке из данных отчёта. Состав и порядок разделов
 * совпадают с Word-шаблоном (template-builder): Word и PDF показывают одно и
 * то же, а данные берут из одного набора (`buildSupplyReportRenderData`).
 *
 * Поля, которых нет в портальном шаблоне april-garant (автор заявки, источник,
 * регион, финансы, конкуренты и т.п.), в PDF стоят, когда заполнены. Прочие
 * поля печатаются всегда: пустое значение подсказывает менеджеру, чего не
 * хватает.
 */
@Injectable()
export class SupplyReportPdfModelService {
    build(
        data: SupplyReportTemplateData,
        domain: string,
        styleCode?: string | null,
    ): SupplyReportPdfModel {
        const render = buildSupplyReportRenderData(data, domain);
        const text = (key: string): string => toText(render[key]);
        const field: FieldFactory = (label, key, optional = false) => {
            const value = text(key);
            return optional && !value ? [] : [{ label, value }];
        };

        const assigned = text('garant_client_assigned_name')
            ? `${text('garant_client_assigned_name')}${text('garant_client_assigned_phone')}`
            : '';

        return {
            styleCode: styleCode ?? SUPPLY_REPORT_PDF_DEFAULT_STYLE_CODE,
            title: 'Отчёт о продаже',
            subtitle: text('total_product_name'),
            sale: this.sale(field),
            client: this.client(field),
            contract: this.contract(field, text),
            products: {
                title: 'Комплект и стоимость',
                groups: data.sets.map(set => this.productGroup(set)),
                totals: this.totals(data, text),
            },
            contents: data.sets
                .flatMap(set => set.contents)
                .map(content => this.content(content)),
            contacts: {
                title: 'Контакты',
                lines: [assigned, text('email_garant')].filter(Boolean),
                rows: asRecords(render.contacts).map(row => this.contact(row)),
            },
            notes: {
                title: 'Описание ситуации, примечания',
                text: text('situation_comments'),
            },
        };
    }

    private sale(field: FieldFactory): SupplyReportPdfSection {
        return {
            title: 'Продажа и поставка',
            fields: [
                ...field('Продажа', 'sale_date'),
                ...field('Клиент ждёт звонка', 'client_call_date'),
                ...field('Поставка', 'supply_date'),
                ...field('Менеджер', 'manager_op'),
                ...field('Автор заявки', 'manager_tmc', true),
                ...field('Источник', 'op_source_select', true),
                ...field('Регион', 'region', true),
                ...field('Битрикс ID', 'bx_deal'),
                ...field('Поставщик', 'provider_fullname'),
            ],
        };
    }

    private client(field: FieldFactory): SupplyReportPdfSection {
        return {
            title: 'Клиент',
            fields: [
                ...field('Организация', 'client_company_name'),
                ...field('ИНН', 'client_inn'),
                // подпись «Фактический адрес:» стоит в самом значении
                ...field(null, 'client_company_primary_address', true),
                ...field('Финансы клиента', 'op_category', true),
                ...field('Особенности оплаты счетов', 'op_client_type', true),
                ...field('Конкуренты', 'op_concurents', true),
                ...field('Что известно', 'supply_information', true),
                // блок реквизитов есть только у порталов с client_rq
                ...field('Реквизиты', 'client_rq', true),
            ],
        };
    }

    private contract(
        field: FieldFactory,
        text: (key: string) => string,
    ): SupplyReportPdfSection {
        return {
            title: 'Договор и счёт',
            fields: [
                ...field('Договор создан', 'is_contract_done'),
                ...field('Дата и номер договора', 'contract_number'),
                ...field('Тип договора', 'contract_type'),
                ...field('Судьба договора', 'contract_result'),
                {
                    label: 'Срок действия',
                    value: `с ${text('contract_start')} по ${text('contract_end')}`,
                },
                // «Период в подарок с … по …»: подпись внутри значения
                ...field(null, 'present_period', true),
                ...field('Счёт создан', 'is_invoice_done'),
                ...field('Дата и номер счёта', 'invoice_number'),
                ...field('Судьба счёта', 'invoice_result'),
                ...field('Дата оплаты', 'first_pay_date'),
            ],
        };
    }

    private totals(
        { prepayment_quantity }: SupplyReportTemplateData,
        text: (key: string) => string,
    ): SupplyReportPdfTotal[] {
        const total = (label: string, value: string, strong = false) => ({
            label,
            value,
            strong,
        });
        return [
            total('Итого стоимость в месяц', text('total_month_sum')),
            // сроки у вариантов разные: каждый стоит под названием своего варианта
            ...(typeof prepayment_quantity === 'number'
                ? [total('Срок аванса (мес.)', String(prepayment_quantity))]
                : []),
            total('Итого стоимость', text('contract_total_sum'), true),
        ];
    }

    private productGroup(
        set: SupplyReportSetData,
    ): SupplyReportPdfProductGroup {
        return {
            title: set.title,
            note: set.title ? supplyReportSetNote(set) : '',
            sum: set.title ? supplyReportSetSum(set) : '',
            rows: set.rows.map(row => this.productRow(row)),
        };
    }

    private content({
        title,
        pk,
        iblocks,
        ifree,
        ltFree,
        ltPaid,
    }: SupplyReportContentData): SupplyReportPdfContent {
        return {
            title: title ? `Наполнение: ${title}` : 'Наполнение',
            legalSupport: {
                label: 'Правовая поддержка',
                // у набора консалтинг один: остальные комплекты честно без него
                value: toText(pk) || (title ? '—' : ''),
            },
            fields: { left: toText(iblocks), right: toText(ifree) },
            legalTech: { left: toText(ltFree), right: toText(ltPaid) },
        };
    }

    private productRow(row: SupplyReportProductRow): SupplyReportPdfProductRow {
        return {
            number: toText(row.productNumber),
            name: toText(row.complectName),
            supply: toText(row.complect_sup),
            defaultPrice: toText(row.productPriceDefault),
            price: toText(row.productPrice),
            quantity: toText(row.productQuantity),
            measure: toText(row.productMeasure),
            sum: toText(row.productSum),
        };
    }

    private contact(row: RenderData): SupplyReportPdfContact {
        return {
            name: toText(row.contact_name),
            post: toText(row.contact_post),
            phone: toText(row.contact_phone),
            status: toText(row.contact_status),
            comment: toText(row.contact_comment),
        };
    }
}
