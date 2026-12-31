import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { ProductTypeEnum } from '@app/konstructor/document-generate/dto/product/product.dto';
import {
    ContractSpecificationCodeEnum,
    ContractSpecificationDto,
} from '@app/konstructor/document-generate/dto/specification/specification.dto';
import {
    buildLtSpecificationRows,
    isLtPaidSpecificationCode,
    isLtSpecificationCode,
    LtPaidPacketRow,
    LtSpecificationRow,
} from '@app/konstructor/document-generate/lib/specification-lt.util';

const textOf = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : '';

const linesOf = (value: unknown): string[] =>
    textOf(value)
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

/**
 * Названия платных пакетов участника. Платный пакет LT — товарная строка
 * основного набора (`lt` и `lt_other`), её `name` — название пакета из
 * каталога. Свёрнутый набор печатается одной итоговой строкой, поэтому
 * строки по типам читаются из `sets.general`, а список `rows` — запасной путь.
 */
const paidPacketNames = (variant: DocumentVariantDto): string[] => {
    const setRows = variant.sets?.general?.[0]?.rows;
    const fromSet = [...(setRows?.lt ?? []), ...(setRows?.lt_other ?? [])];
    const rows = fromSet.length
        ? fromSet
        : (variant.rows ?? []).filter(
              row =>
                  row.type === 'general' &&
                  (row.productType === ProductTypeEnum.lt ||
                      row.productType === ProductTypeEnum.lt_other),
          );
    return rows
        .map(row => textOf(row.name) || textOf(row.shortName))
        .filter(Boolean);
};

/** Сервисы LT из наполнения участника: бесплатная часть и платные пакеты вместе. */
const ltGroupServices = (variant: DocumentVariantDto): string[] => [
    ...new Set(
        (variant.complect ?? [])
            .filter(group => group.type === INFOBLOCK_GROUP_TYPE.LT)
            .flatMap(group =>
                group.value
                    .filter(item => item.checked)
                    .map(item => textOf(item.name))
                    .filter(Boolean),
            ),
    ),
];

/**
 * Платные пакеты участника без поля `lt`. Название — по товару-пакету.
 * Состав пакета известен, когда пакет один: сервисы наполнения без тех, что
 * перечислены в бесплатной части заявки. Пакетов несколько — наполнение не
 * делится между ними, и печатаются одни названия.
 */
const paidPacketsFromRows = (
    variant: DocumentVariantDto,
    base: ContractSpecificationDto,
): LtPaidPacketRow[] => {
    const names = paidPacketNames(variant);
    if (names.length !== 1) {
        return names.map(name => ({ name, services: [] }));
    }
    const freeServicesCode: string =
        ContractSpecificationCodeEnum.LT_FREE_SERVICES;
    const free = new Set(
        linesOf(
            base?.items?.find(item => item.code === freeServicesCode)?.value,
        ),
    );
    return [
        {
            name: names[0],
            services: ltGroupServices(variant).filter(
                service => !free.has(service),
            ),
        },
    ];
};

/**
 * Legal Tech участника, который пришёл без поля `lt` (старый фронт).
 * Бесплатная часть остаётся из спецификации заявки, платные пакеты
 * собираются по строкам варианта: название пакета лежит в товаре.
 */
export const fallbackLtRows = (
    variant: DocumentVariantDto,
    base: ContractSpecificationDto,
): LtSpecificationRow[] => [
    ...(base?.items ?? [])
        .filter(
            item =>
                isLtSpecificationCode(item.code) &&
                !isLtPaidSpecificationCode(item.code),
        )
        .map(item => ({ code: item.code, value: textOf(item.value) })),
    ...buildLtSpecificationRows({
        freePacket: '',
        freeServices: [],
        paidPackets: paidPacketsFromRows(variant, base),
    }),
];
