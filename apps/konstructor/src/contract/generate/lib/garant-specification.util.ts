import { BadRequestException } from '@nestjs/common';
import { ContractGarantSectionDto } from '@app/konstructor/document-generate/dto/complect/contract-garant-section.dto';
import { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import { SupplyTypeEnum } from '@app/konstructor/document-generate/type/bx-rq.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { SupplyDto } from '@app/konstructor/dto/supply.dto';
import { consaltingFromComplect } from '../../specification-form/lib/contract-consalting.util';
import { supplyTextsForContract } from '../../specification-form/lib/contract-form.util';
import { getContractIBlocks } from '../../specification-form/lib/contract-iblocks.util';
import type { ContractGarantData } from '../type/contract-generate.type';
import {
    parseSpecificationLines,
    type FlatSpecification,
    type SpecificationLine,
} from './specification-lines.util';

/** Поля спецификации, из которых состоит блок Гаранта. */
export type GarantFlatFields = Pick<
    FlatSpecification,
    | 'complect_name'
    | 'infoblocks'
    | 'legal_techs'
    | 'specification_services'
    | 'specification_pk'
    | 'supply_contract'
    | 'supply_comment_1'
    | 'logins_quantity'
>;

/** Вид размещения, примечание к нему и число доступов одной строки. */
export interface GarantSupplyTexts {
    name: string;
    comment: string;
    loginsQuantity: string;
}

const toSupplyType = (value: unknown): SupplyTypeEnum =>
    value === SupplyTypeEnum.PROXIMA
        ? SupplyTypeEnum.PROXIMA
        : SupplyTypeEnum.INTERNET;

/**
 * Тексты поставки строки Гаранта: вид размещения, примечание и число
 * доступов, как их печатает форма договора. Тексты уже лежат в поставке
 * строки (`currentSupply`) после дополнения её справочником поставок.
 */
export const garantSupplyTexts = (
    supply: SupplyDto,
    contractType: CONTRACT_LTYPE,
): GarantSupplyTexts => {
    const texts = supplyTextsForContract(
        supply,
        contractType,
        toSupplyType(supply.type),
    );
    return {
        name: texts.name,
        comment: texts.comment,
        loginsQuantity: texts.loginsQuantity,
    };
};

/** Названия отмеченных блоков группы Legal Tech: по строке на сервис. */
const legalTechNames = (complect: readonly ComplectDto[]): string[] =>
    complect
        .filter(group => group.type === INFOBLOCK_GROUP_TYPE.LT)
        .flatMap(group => group.value)
        .filter(block => block.checked !== false)
        .map(block => block.name || block.title || '')
        .filter(Boolean);

/** Строка попадает в разбор только с текстом: пустые поля блок не раздувают. */
const lineOf = (code: string, value: string): SpecificationLine[] =>
    value ? [{ code, value }] : [];

/**
 * Строки спецификации раздела наполнения: те же коды и те же значения, что
 * кладёт в спецификацию форма договора (`buildSpecificationItems`), только из
 * наполнения одного раздела. Дальше их читает общий плоский разбор, поэтому
 * переводы строк и обёртки полей совпадают с плоскими полями договора.
 */
export const garantSpecificationLines = (input: {
    domain: string;
    complect: readonly ComplectDto[];
    names: readonly string[];
    rows: readonly ProductRowDto[];
    supply: GarantSupplyTexts | null;
}): SpecificationLine[] => {
    const blocks = getContractIBlocks([...input.complect]);
    const consalting = consaltingFromComplect(input.complect, input.rows);
    const legalTech = legalTechNames(input.complect).join('\n');
    const isGarantPortal = input.domain === 'april-garant.bitrix24.ru';

    return [
        {
            code: 'complect_name',
            value: input.names.join(' \n'),
        },
        ...lineOf('specification_pk', consalting.name),
        ...(isGarantPortal
            ? [
                  ...lineOf('specification_ismall', blocks.smallIBlocks),
                  ...lineOf('specification_ibig', blocks.bigIBlocks),
              ]
            : lineOf('specification_iblocks', blocks.allIBlocks)),
        ...lineOf('specification_ers', blocks.ers),
        ...lineOf('specification_ers_packets', blocks.erPackets),
        ...lineOf('specification_ers_in_packets', blocks.ersInPacket),
        ...lineOf('specification_ifree', blocks.freeIBlocks),
        ...lineOf('specification_lt_services', legalTech),
        ...lineOf('specification_services', blocks.starLtBlocks),
        ...lineOf('specification_supply', input.supply?.name ?? ''),
        ...lineOf('specification_supply_comment', input.supply?.comment ?? ''),
        ...lineOf(
            'specification_supply_quantity',
            input.supply?.loginsQuantity ?? '',
        ),
    ];
};

/** Блок Гаранта из плоских полей спецификации. */
const garantOf = (
    number: number,
    flat: GarantFlatFields,
): ContractGarantData => ({
    garant_number: number,
    complect_name: flat.complect_name,
    infoblocks: flat.infoblocks,
    legal_techs: flat.legal_techs,
    specification_services: flat.specification_services,
    specification_pk: flat.specification_pk,
    supply_contract: flat.supply_contract,
    supply_comment_1: flat.supply_comment_1,
    logins_quantity: flat.logins_quantity,
});

/** Строка Гаранта раздела; индекс за пределами `rows` — ошибка запроса. */
const sectionRow = (
    section: ContractGarantSectionDto,
    rows: readonly ProductRowDto[],
): ProductRowDto | undefined => {
    if (section.rowIndex === undefined) return undefined;
    const row = rows[section.rowIndex];
    if (!row) {
        throw new BadRequestException(
            `Раздел «${section.title}»: rowIndex ${section.rowIndex} указывает за пределы rows (строк: ${rows.length})`,
        );
    }
    return row;
};

export interface GarantsInput {
    domain: string;
    contractType: CONTRACT_LTYPE;
    /** Разделы по Гарантам; без них — один Гарант из плоской спецификации. */
    sections?: readonly ContractGarantSectionDto[] | null;
    /** Строки набора (после дополнения текстами поставок): по `rowIndex` раздела. */
    rows: readonly ProductRowDto[];
    /** Плоская спецификация набора: единственный Гарант и запасные тексты поставки. */
    flat: GarantFlatFields;
}

/**
 * Блоки спецификации по Гарантам. Разделов нет — один Гарант из плоской
 * спецификации, так шаблон с циклом печатается и на запросе без `complects`.
 * Раздел даёт Гаранту название, наполнение, Legal Tech, другие сервисы и
 * правовую поддержку; вид размещения, примечание и число доступов идут из
 * строки `rows[rowIndex]`, а без строки — из плоской спецификации набора.
 * Массив никогда не пуст: docxtemplater вырезает блок цикла по пустому.
 */
export const buildGarants = (input: GarantsInput): ContractGarantData[] => {
    const sections = input.sections ?? [];
    if (!sections.length) return [garantOf(1, input.flat)];

    return sections.map((section, index) => {
        const row = sectionRow(section, input.rows);
        const supply = row?.currentSupply
            ? garantSupplyTexts(row.currentSupply, input.contractType)
            : null;
        const flat = parseSpecificationLines(
            input.domain,
            garantSpecificationLines({
                domain: input.domain,
                complect: section.complect,
                names: [section.title],
                rows: row ? [row] : [],
                supply,
            }),
        );
        return garantOf(index + 1, {
            ...flat,
            // название Гаранта — заголовок блока: без обёртки переводами строк,
            // которой плоское complect_name отделяет список названий в ячейке
            complect_name: section.title.trim(),
            // нет строки Гаранта — поставка берётся из общей спецификации набора
            ...(supply
                ? {}
                : {
                      supply_contract: input.flat.supply_contract,
                      supply_comment_1: input.flat.supply_comment_1,
                      logins_quantity: input.flat.logins_quantity,
                  }),
        });
    });
};
