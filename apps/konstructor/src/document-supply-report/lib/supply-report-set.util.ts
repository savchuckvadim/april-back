import type { ContractDto } from '../../dto/contract.dto';
import type { ProductRowDto } from '../../document-generate/dto/product-row/product-row.dto';
import {
    ProductTypeEnum,
    type ProductDto,
} from '../../document-generate/dto/product/product.dto';
import {
    ContractSpecificationCodeEnum,
    type ContractSpecificationItemDto,
} from '../../document-generate/dto/specification/specification.dto';
import type { ContractGarantSectionDto } from '../../document-generate/dto/complect/contract-garant-section.dto';
import type { DocumentVariantDto } from '../../document-generate/dto/document-variant/document-variant.dto';
import { roundMoney } from '../../document-generate/lib/money.util';
import {
    productTermOf,
    termMonthSum,
    type ProductTerm,
} from '../../document-generate/lib/product-term.util';
import {
    complectSpecificationOf,
    saleGoodsOf,
    rowOfSection,
    splitComplectsOf,
    unsplitLtServices,
    variantSpecificationOf,
} from '../../document-generate/lib/sale-set.util';
import {
    readErPackets,
    type ErCatalogPacket,
} from '../../document-generate/lib/specification-er.util';
import { readLtPaidPackets } from '../../document-generate/lib/specification-lt.util';
import { CONTRACT_LTYPE } from '../../document-generate/type/contract.type';
import type { DocumentSupplyReportGenerateDto } from '../dto/document-supply-report-generate.dto';
import { readFieldText, toMoneyString } from './supply-report.util';

/** Строка таблицы товаров: ключи совпадают с метками Word-шаблона. */
export type SupplyReportProductRow = Record<string, string | number>;

/** Комплект строки: вид размещения и носитель. */
export interface SupplyReportComplectRow {
    complect_name: string;
    complect_sup: string;
    complect_hdd: string;
}

/** Наполнение одного комплекта или всего набора, готовым текстом. */
export interface SupplyReportContentData {
    /** Чьё это наполнение; в отчёте оно одно — пусто. */
    title: string;
    iblocks: string;
    ifree: string;
    ltFree: string;
    ltPaid: string;
    pk: string;
}

/** Деньги набора: сумма, срок и цена месяца. */
export interface SupplyReportMoney {
    sum: number;
    month: number;
    term: ProductTerm;
}

/** Итоговая строка набора. */
export interface SupplyReportSetTotal extends SupplyReportMoney {
    name: string;
    supplyName: string;
    measure: string;
}

/** Один набор отчёта: вариант комплекта или сборка сделки без вариантов. */
export interface SupplyReportSetData {
    /** Название варианта; набор в отчёте один — пусто. */
    title: string;
    contractName: string;
    rows: SupplyReportProductRow[];
    complects: SupplyReportComplectRow[];
    /** Деньги по строкам товаров. */
    money: SupplyReportMoney;
    /** Итог по итоговой строке; её нет — итогов под таблицей тоже нет. */
    total: SupplyReportSetTotal | null;
    /** Наполнение: по записи на комплект, когда их несколько. */
    contents: SupplyReportContentData[];
}

/** Наполнение набора из запроса: чьё оно и чем описано. */
interface ContentSource {
    title: string;
    items: ContractSpecificationItemDto[];
    /** Legal Tech одним списком: раздел пришёл без деления на части. */
    ltServices: string[];
}

interface SetSource {
    title: string;
    contractType: CONTRACT_LTYPE;
    contract: ContractDto;
    supplyType?: string;
    rows: readonly ProductRowDto[];
    total: ProductRowDto | undefined;
    contents: ContentSource[];
}

/** Комплект вместе с поставкой: одинаковых комплектов в наборе может быть два. */
const complectTitle = (
    complect: ContractGarantSectionDto,
    { rows }: DocumentVariantDto,
): string =>
    [
        complect.title,
        complect.supplyName ||
            rowOfSection(complect, rows)?.currentSupply?.name,
    ]
        .filter(Boolean)
        .join(', ');

/** Вариант: свой договор, товары и наполнение каждого комплекта. */
const variantSource = (
    variant: DocumentVariantDto,
    index: number,
    isOnly: boolean,
): SetSource => {
    const title = isOnly ? '' : variant.title || `Набор ${index + 1}`;
    const complects = splitComplectsOf(variant);
    return {
        title,
        contractType: variant.contractType,
        contract: variant.contract,
        supplyType: variant.supply?.type,
        rows: saleGoodsOf(variant).rows,
        total: variant.total,
        contents: complects.length
            ? complects.map(complect => ({
                  title: [title, complectTitle(complect, variant)]
                      .filter(Boolean)
                      .join('. '),
                  items: complectSpecificationOf(complect, variant).items,
                  ltServices: unsplitLtServices(complect),
              }))
            : [
                  {
                      title,
                      items: (
                          variant.contractSpecificationState ??
                          variantSpecificationOf(variant)
                      ).items,
                      ltServices: [],
                  },
              ],
    };
};

/** Запрос без вариантов (прежний фронт, легаси): один набор из полей запроса. */
const plainSource = (dto: DocumentSupplyReportGenerateDto): SetSource => {
    // конструктор шлёт total то объектом, то массивом строк
    const total = dto.total as ProductRowDto | ProductRowDto[];
    return {
        title: '',
        contractType: dto.contractType,
        contract: dto.contract,
        supplyType: dto.supply?.type,
        rows: dto.arows,
        total: Array.isArray(total) ? total[0] : total,
        contents: [
            {
                title: '',
                items: dto.contractSpecificationState.items,
                ltServices: [],
            },
        ],
    };
};

/** Пункты спецификации, которые относятся к договору и поставке набора. */
const relevantItems = (
    items: readonly ContractSpecificationItemDto[],
    { contractType, supplyType }: SetSource,
): ContractSpecificationItemDto[] =>
    items.filter(
        item =>
            item.contractType?.includes(contractType) &&
            // supplies — enum SupplyTypeEnum, а тип поставки приходит строкой
            (!supplyType ||
                (item.supplies ?? []).some(
                    supply => String(supply) === supplyType,
                )),
    );

/** Пункты, которые входят в список информационных блоков своим текстом. */
const IBLOCK_CODES: readonly string[] = [
    ContractSpecificationCodeEnum.IBLOCKS,
    ContractSpecificationCodeEnum.IERS,
];

/** Пакеты ЭР и их состав: печатаются вместе, см. ersText. */
const ER_PACKET_CODES: readonly string[] = [
    ContractSpecificationCodeEnum.IERS_PACKETS,
    ContractSpecificationCodeEnum.IERS_IN_PACKETS,
];

/** Отдельные ЭР раньше пакетов: под названием пакета они читались бы как его состав. */
const ersText = (
    items: ContractSpecificationItemDto[],
    erCatalog: readonly ErCatalogPacket[],
): string => {
    const { packets, separateErs } = readErPackets(items, erCatalog);
    return [
        ...separateErs,
        // состав пакета неизвестен — печатается одно название
        ...packets.flatMap(({ name, ers }) =>
            ers.length ? [`${name}: `, ...ers] : [name],
        ),
    ]
        .map(line => `${line}\n`)
        .join('');
};

const freeLtText = (
    valueOf: (code: string) => string,
    ltServices: readonly string[],
): string => {
    if (ltServices.length) return `Legal Tech: \n${ltServices.join('\n')}`;
    const packet = valueOf(ContractSpecificationCodeEnum.LT_FREE);
    if (!packet) return '';
    const services = valueOf(ContractSpecificationCodeEnum.LT_FREE_SERVICES);
    return `Бесплатный LT ${packet}${services ? `: \n${services}` : ''}`;
};

const buildContent = (
    { title, items, ltServices }: ContentSource,
    set: SetSource,
    erCatalog: readonly ErCatalogPacket[],
): SupplyReportContentData => {
    const relevant = relevantItems(items, set);
    const valueOf = (code: string): string =>
        readFieldText(relevant.find(item => item.code === code)?.value);

    let ers = ersText(relevant, erCatalog);
    let iblocks = '';
    for (const { code, value } of relevant) {
        if (IBLOCK_CODES.includes(code)) {
            iblocks += `${readFieldText(value)}\n`;
        } else if (ER_PACKET_CODES.includes(code)) {
            // оба пункта одним блоком, на месте первого из них
            iblocks += ers;
            ers = '';
        }
    }
    return {
        title,
        iblocks,
        ifree: valueOf(ContractSpecificationCodeEnum.IFREE),
        ltFree: freeLtText(valueOf, ltServices),
        // каждый платный пакет своей строкой (легаси склеивал все в одну)
        ltPaid: readLtPaidPackets(relevant)
            .map(({ name, services }) =>
                services.length
                    ? `Платный Пакет Legal Tech ${name}: \n${services.map(service => `${service}\n`).join('')}`
                    : `Платный Пакет Legal Tech ${name}`,
            )
            .join('\n'),
        pk: valueOf(ContractSpecificationCodeEnum.PK),
    };
};

/**
 * Строки таблицы товаров; нумерация у наборов отчёта сквозная.
 * Порт `ContractController::getSupplyProducts` (Laravel, строка 4353).
 */
const buildRows = (
    { contractType, contract, rows }: SetSource,
    rowsBefore: number,
): SupplyReportProductRow[] => {
    // название продукта лежит во вложенной модели контракта: её конструктор
    // заполняет из справочника портала
    const productName = contract.contract?.productName ?? '';
    const contractName =
        contractType === CONTRACT_LTYPE.SERVICE
            ? productName
            : `${productName} длительность ${contract.prepayment || 1} мес. `;

    return rows.map((row, index) => {
        const quantity = row.price?.quantity ?? 0;
        return {
            productNumber: rowsBefore + index + 1,
            productName: `${contractName}(${row.name})`,
            productQuantity: quantity,
            productMeasure: row.price?.measure?.name ?? '',
            productPrice: toMoneyString(row.price?.current),
            productSum: toMoneyString(row.price?.sum),
            // вид размещения показываем только у гарантовских строк
            complect_sup:
                row.productType === ProductTypeEnum.garant
                    ? (row.currentSupply?.name ?? '')
                    : '',
            complectName: row.name,
            productPriceDefault: toMoneyString(row.price?.default),
            // Laravel произведение считает, но в строку таблицы не кладёт:
            // оставлено для шаблонов, где оно нужно
            productTotalQuantity:
                quantity * (row.product?.contractCoefficient ?? 1),
        };
    });
};

const buildComplects = (
    rows: readonly ProductRowDto[],
): SupplyReportComplectRow[] =>
    rows.map(row => {
        // contractSupplyProp1 в ProductDto не объявлен — его кладёт
        // конструктор рядом с остальными полями продукта
        const product = row.product as ProductDto & {
            contractSupplyProp1?: string;
        };
        return {
            complect_name: row.name,
            complect_sup: row.supply?.name || '',
            complect_hdd: row.supply?.name
                ? (product?.contractSupplyProp1 ?? '')
                : '',
        };
    });

const moneyOf = (sum: number, term: ProductTerm): SupplyReportMoney => ({
    sum,
    month: termMonthSum(sum, term),
    term,
});

/**
 * Сумма по строкам. Округляется до копеек и после сложения: копеечные
 * слагаемые дают хвост плавающей точки (21604.8 + 43209.6 =
 * 64814.399999999994), а он печатается в отчёте.
 */
const buildMoney = ({
    contractType,
    rows,
    total,
}: SetSource): SupplyReportMoney =>
    moneyOf(
        roundMoney(
            rows.reduce(
                (acc, row) => acc + roundMoney(Number(row.price?.sum) || 0),
                0,
            ),
        ),
        productTermOf(
            total?.price?.quantity || 1,
            total?.product?.contractCoefficient || 1,
            contractType === CONTRACT_LTYPE.LIC,
        ),
    );

/**
 * Итог по итоговой строке.
 * Порт `ContractController::getSupplyTotal` (Laravel, строка 4462). От Laravel
 * отличается срок нескольких лицензий: он остаётся сроком одной, а месяц
 * считается за все.
 */
const buildTotal = ({
    contractType,
    total,
}: SetSource): SupplyReportSetTotal | null =>
    total
        ? {
              name: total.name ?? '',
              supplyName: total.supply?.name ?? '',
              measure: total.price?.measure?.name ?? '',
              ...moneyOf(
                  Number(total.price?.sum) || 0,
                  productTermOf(
                      Number(total.price?.quantity) || 0,
                      Number(total.product?.contractCoefficient) || 1,
                      contractType === CONTRACT_LTYPE.LIC,
                  ),
              ),
          }
        : null;

/**
 * Наборы отчёта. Варианты пришли: по набору на вариант, у каждого свой
 * договор, товары, итог и наполнение по комплектам. Без них один набор из
 * полей запроса, как и раньше.
 */
export const buildSupplyReportSets = (
    dto: DocumentSupplyReportGenerateDto,
    erCatalog: readonly ErCatalogPacket[],
): SupplyReportSetData[] => {
    const variants = dto.variants ?? [];
    const sources = variants.length
        ? variants.map((variant, index) =>
              variantSource(variant, index, variants.length === 1),
          )
        : [plainSource(dto)];
    let rowsBefore = 0;
    return sources.map(source => {
        const rows = buildRows(source, rowsBefore);
        rowsBefore += rows.length;
        return {
            title: source.title,
            contractName: source.contract.aprilName,
            rows,
            complects: buildComplects(source.rows),
            money: buildMoney(source),
            total: buildTotal(source),
            contents: source.contents.map(content =>
                buildContent(content, source, erCatalog),
            ),
        };
    });
};
