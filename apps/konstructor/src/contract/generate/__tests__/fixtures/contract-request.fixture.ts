import { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { ContractGarantSectionDto } from '@app/konstructor/document-generate/dto/complect/contract-garant-section.dto';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { ContractSpecificationItemDto } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { SupplyTypeEnum } from '@app/konstructor/document-generate/type/bx-rq.type';
import { ContractDto } from '@app/konstructor/dto/contract.dto';
import { SupplyDto } from '@app/konstructor/dto/supply.dto';
import { mergeComplects } from '../../../../offer-word/multi/lib/variants/merge-document-variants';
import { consaltingFromComplect } from '../../../specification-form/lib/contract-consalting.util';
import {
    buildSpecificationItems,
    filterSpecificationItems,
    supplyTextsForContract,
} from '../../../specification-form/lib/contract-form.util';
import { getContractIBlocks } from '../../../specification-form/lib/contract-iblocks.util';
import { ContractGenerateDto } from '../../dto/contract-generate.dto';

/**
 * Запросы договора для тестов и dev-скрипта `contract:sample`: те же формы,
 * что присылает фронт (строки, итог, наполнение по группам, спецификация из
 * общей формы договора), только с короткими готовыми текстами. Спецификация
 * собирается боевой `buildSpecificationItems`, поэтому её коды и значения
 * совпадают с настоящими.
 */

export const FIXTURE_DOMAIN = 'april-garant.bitrix24.ru';

/** Поставка «Интернет N ОД» с готовыми текстами договора. */
export const internetSupply = (users: number): SupplyDto =>
    ({
        code: `internet_${users}`,
        usersQuantity: users,
        type: 'internet',
        number: users,
        name: `Интернет ${users} ОД`,
        coefficient: 1,
        quantityForKp: `Интернет версия на ${users} одновременных доступа к системе`,
        contractName: `В электронном виде по каналам связи посредством сети Интернет. Многопользовательская Интернет-версия ${users}`,
        contractPropComment: `Количество одновременных доступов: ${users}`,
        contractPropLoginsQuantity: `${users} (логинов и паролей)`,
        contractPropEmail: 'Доступ выдаётся на email Заказчика',
    }) as SupplyDto;

/** Поставка «Проксима» (установочная): другой вид поставки для проверок. */
export const proximaSupply = (): SupplyDto =>
    ({
        code: 'proxima_flash',
        type: 'proxima',
        number: 10,
        name: 'Проксима Флэш',
        coefficient: 1,
        quantityForKp: 'На переносном флэш-накопителе',
        contractName: 'На переносном флэш-накопителе',
        contractPropLoginsQuantity: '',
    }) as SupplyDto;

const contractOf = (type: CONTRACT_LTYPE, prepayment: number): ContractDto =>
    ({
        id: 1,
        contract: {
            id: 1,
            name: 'Договор услуг',
            shortName: type,
            fullName: 'Договор услуг',
            created_at: '2026-01-01',
            updated_at: null,
            productName: 'Услуги по сопровождению Систем ГАРАНТ',
        },
        code: type,
        shortName: type,
        number: 1,
        aprilName: 'Договор услуг',
        bitrixName: 'Договор услуг',
        discount: 0,
        itemId: 1,
        prepayment,
        order: 1,
        measureCode: 1,
        measureFullName: 'Месяц',
        measureId: 1,
        measureName: 'мес.',
        measureNumber: 1,
    }) as unknown as ContractDto;

/** Блок наполнения: отмеченный, вес 1 — «большой». */
const block = (
    name: string,
    over: Partial<ComplectDto['value'][number]> = {},
): ComplectDto['value'][number] => ({
    name,
    title: name,
    code: name,
    checked: true,
    weight: 1,
    ...over,
});

const group = (
    type: ComplectDto['type'],
    groupsName: string,
    names: string[],
    over: Partial<ComplectDto['value'][number]> = {},
): ComplectDto => ({
    type,
    groupsName,
    value: names.map(name => block(name, over)),
});

/** Наполнение одного Гаранта: НПА, ЭР, Legal Tech, консалтинг, СТАР. */
export interface GarantContent {
    /** Название Гаранта — строка таблицы цен и заголовок раздела */
    title: string;
    /** Одновременных доступов в поставке Гаранта */
    users: number;
    /** Цена за месяц */
    monthPrice: number;
    npa?: string[];
    er?: string[];
    legalTech?: string[];
    consulting?: string[];
    star?: string[];
}

/** Группы наполнения Гаранта в порядке, в котором их присылает фронт. */
export const garantGroups = (content: GarantContent): ComplectDto[] =>
    [
        group(
            INFOBLOCK_GROUP_TYPE.NPA,
            'Нормативно-правовые акты',
            content.npa ?? ['Законодательство России'],
        ),
        content.er?.length
            ? group(
                  INFOBLOCK_GROUP_TYPE.ER,
                  'Энциклопедии решений',
                  content.er,
                  { weight: 0.5 },
              )
            : null,
        content.legalTech?.length
            ? group(INFOBLOCK_GROUP_TYPE.LT, 'Legal Tech', content.legalTech)
            : null,
        content.consulting?.length
            ? group(
                  INFOBLOCK_GROUP_TYPE.CONSULTING,
                  'Правовой консалтинг',
                  content.consulting,
              )
            : null,
        content.star?.length
            ? group(INFOBLOCK_GROUP_TYPE.STAR, 'СТАР', content.star)
            : null,
    ].filter((item): item is ComplectDto => item !== null);

/** Месяцев договора услуг в фикстурах. */
const TERM_MONTHS = 12;

/** Строка таблицы цен Гаранта. */
export const garantRow = (
    content: GarantContent,
    over: { supply?: SupplyDto; months?: number } = {},
): ProductRowDto => {
    const months = over.months ?? TERM_MONTHS;
    const supply = over.supply ?? internetSupply(content.users);
    const sum = content.monthPrice * months;
    return {
        number: 1,
        name: content.title,
        shortName: content.title,
        type: 'general',
        id: 0,
        setId: 0,
        isUpdating: false,
        productType: 'garant',
        complect: { type: 'prof', number: 1 },
        contract: { name: 'Договор услуг', number: 1 },
        supply: {
            name: supply.name,
            forkp: supply.quantityForKp ?? '',
            number: supply.number,
            type: supply.type,
        },
        price: {
            default: content.monthPrice,
            current: content.monthPrice,
            measure: {
                id: 1,
                code: 1,
                type: 1,
                name: 'Месяц',
                contractNumber: 1,
            },
            month: content.monthPrice,
            quantity: months,
            discount: { precent: 1, amount: 0, current: 'percent' },
            sum,
        },
        product: {
            number: 1,
            name: content.title,
            productId: null,
            complectNumber: 1,
            complectName: content.title,
            withConsalting: Boolean(content.consulting?.length),
            complectType: 'prof',
            abs: false,
            supplyNumber: supply.number,
            supplyName: supply.name,
            supplyType: supply.type,
            quantityForKp: supply.quantityForKp ?? '',
            contractCoefficient: 1,
            contract: contractOf(CONTRACT_LTYPE.SERVICE, 1),
            supply,
            type: 'garant',
        },
        currentSupply: supply,
    } as unknown as ProductRowDto;
};

/** Итоговая строка набора: суммы строк, срок и поставка первой строки. */
export const totalOf = (
    rows: ProductRowDto[],
    name?: string,
): ProductRowDto => {
    const [first] = rows;
    const sum = (pick: (row: ProductRowDto) => number): number =>
        Number(rows.reduce((acc, row) => acc + pick(row), 0).toFixed(2));
    return {
        ...first,
        name: name ?? rows.map(row => row.name).join(' + '),
        shortName: 'service',
        price: {
            ...first.price,
            default: sum(row => row.price.default),
            current: sum(row => row.price.current),
            month: sum(row => row.price.month),
            sum: sum(row => row.price.sum),
        },
    };
};

/** Строки спецификации договора из общей формы: боевой сборщик и фильтр. */
export const specificationItemsOf = (
    rows: ProductRowDto[],
    groups: ComplectDto[],
    contractType: CONTRACT_LTYPE = CONTRACT_LTYPE.SERVICE,
): ContractSpecificationItemDto[] => {
    const [first] = rows;
    const ltNames = groups
        .filter(item => item.type === INFOBLOCK_GROUP_TYPE.LT)
        .flatMap(item => item.value.map(blockItem => blockItem.name));
    const supplyType =
        first.currentSupply.type === 'proxima'
            ? SupplyTypeEnum.PROXIMA
            : SupplyTypeEnum.INTERNET;
    const items = buildSpecificationItems({
        contractType,
        supplyType,
        supply: supplyTextsForContract(
            first.currentSupply,
            contractType,
            supplyType,
        ),
        contractCoefficient: 1,
        productNames: rows.map(row => row.name),
        rows: rows.map(row => ({
            month: row.price.month,
            sum: row.price.sum,
            quantity: row.price.quantity,
        })),
        consalting: consaltingFromComplect(groups, rows),
        lt: {
            freePacket: ltNames.length ? 'Legal Tech. Малый пакет' : '',
            freeServices: ltNames,
            paidPacket: '',
            paidServices: [],
        },
        iblocks: getContractIBlocks(groups),
    });
    return filterSpecificationItems(items, {
        supplyType,
        contractType,
        clientType: 'org' as never,
    });
};

/** Раздел договора по Гаранту: название, наполнение и индекс строки. */
export const garantSection = (
    content: GarantContent,
    rowIndex?: number,
): ContractGarantSectionDto => ({
    title: content.title,
    complect: garantGroups(content),
    ...(rowIndex === undefined ? {} : { rowIndex }),
});

/** Всё, что собирает один набор строк договора. */
export interface GarantSetFixture {
    rows: ProductRowDto[];
    total: ProductRowDto;
    complect: ComplectDto[];
    sections: ContractGarantSectionDto[];
    items: ContractSpecificationItemDto[];
}

/** Набор из Гарантов: строки, итог, объединённое наполнение, разделы и спецификация. */
export const garantSet = (
    contents: GarantContent[],
    over: { supply?: SupplyDto; months?: number } = {},
): GarantSetFixture => {
    const rows = contents.map(content => garantRow(content, over));
    const complect = mergeComplects(contents.map(garantGroups));
    return {
        rows,
        total: totalOf(rows),
        complect,
        sections: contents.map((content, index) =>
            garantSection(content, index),
        ),
        items: specificationItemsOf(rows, complect),
    };
};

/** Запрос договора по набору Гарантов; `sections: true` добавляет разделы по Гарантам. */
export const contractRequest = (
    set: GarantSetFixture,
    over: Partial<ContractGenerateDto> & { sections?: boolean } = {},
): ContractGenerateDto => {
    const { sections, ...rest } = over;
    return {
        domain: FIXTURE_DOMAIN,
        companyId: '100',
        dealId: '200',
        providerId: 12,
        userId: 5,
        contractType: CONTRACT_LTYPE.SERVICE,
        clientType: ClientTypeEnum.ORG,
        complect: set.complect,
        supply: {
            name: set.rows[0].currentSupply.name,
            forkp: set.rows[0].currentSupply.quantityForKp ?? '',
            number: set.rows[0].currentSupply.number,
            type: set.rows[0].currentSupply.type,
        },
        contract: contractOf(CONTRACT_LTYPE.SERVICE, 1),
        regions: { inComplect: [], favorite: [], noWidth: [] },
        rows: set.rows,
        total: set.total,
        contractNumber: '17/26',
        contractStart: '2026-12-01',
        contractEnd: '2027-11-30',
        contractCreateDate: '2026-11-23',
        firstPayDate: '2026-12-05',
        garantClientAssignedName: 'Иванова Мария Петровна',
        garantClientEmail: 'ivanova@example.ru',
        bxrq: { fields: [] },
        contractSpecificationState: { items: set.items },
        ...(sections ? { complects: set.sections } : {}),
        ...rest,
    } as unknown as ContractGenerateDto;
};

/** Общий набор варианта построчно; `show`: набор продаётся одной строкой. */
export const generalSetsOf = (
    rows: ProductRowDto[],
    show = false,
): DocumentVariantDto['sets'] =>
    ({
        general: [{ id: 0, show, rows: { garant: rows }, total: [] }],
        alternative: [],
    }) as unknown as DocumentVariantDto['sets'];

/** Вариант комплекта для режима «все варианты одним договором». */
export const variantOf = (
    title: string,
    contents: GarantContent[],
    over: Partial<DocumentVariantDto> & {
        supply?: SupplyDto;
        months?: number;
        withSections?: boolean;
    } = {},
): DocumentVariantDto => {
    const { withSections = true, months, supply, ...rest } = over;
    const set = garantSet(contents, { supply, months });
    const first = set.rows[0].currentSupply;
    return {
        variantSmartId: null,
        title,
        contractType: CONTRACT_LTYPE.SERVICE,
        complect: set.complect,
        ...(withSections ? { complects: set.sections } : {}),
        contract: contractOf(CONTRACT_LTYPE.SERVICE, 1),
        supply: first,
        rows: set.rows,
        sets: { general: [], alternative: [] },
        total: set.total,
        contractSpecificationState: { items: set.items },
        ...rest,
    } as unknown as DocumentVariantDto;
};

/** Гаранты, которыми пользуются сценарии. */
export const OFFICE: GarantContent = {
    title: 'ГАРАНТ-Профессионал. Офис',
    users: 3,
    monthPrice: 9400,
    npa: ['Законодательство России', 'Региональное законодательство'],
    er: ['Энциклопедия решений. Налоги'],
};

export const JURIST: GarantContent = {
    title: 'ГАРАНТ-Профессионал. Юрист',
    users: 5,
    monthPrice: 11800,
    npa: ['Законодательство России', 'Судебная практика'],
    consulting: ['Горячая линия'],
};

export const LEGAL_TECH: GarantContent = {
    title: 'ГАРАНТ-Профессионал. Legal Tech',
    users: 5,
    monthPrice: 6200,
    npa: ['Законодательство России'],
    legalTech: ['Сутяжник', 'Конструктор правовых документов'],
    star: ['СТАР. Пакет «Старт»'],
};
