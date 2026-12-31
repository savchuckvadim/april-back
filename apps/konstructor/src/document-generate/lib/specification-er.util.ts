import { ContractSpecificationCodeEnum } from '../dto/specification/specification.dto';

/** Строка спецификации: ровно то, что читают помощники энциклопедий решений. */
interface SpecificationRow {
    code: string;
    value?: unknown;
}

/** Блок каталога под обоими названиями: в спецификацию попадает любое из них. */
export interface ErCatalogBlock {
    name: string;
    title?: string | null;
}

/** Пакет энциклопедий решений каталога и энциклопедии, которые в него входят. */
export interface ErCatalogPacket extends ErCatalogBlock {
    ers: ErCatalogBlock[];
}

/** Пакет ЭР в документе. Пустой `ers`: состав неизвестен, печатается одно название. */
export interface ErPacketRow {
    name: string;
    ers: string[];
}

export interface ErPacketsContent {
    packets: ErPacketRow[];
    /** ЭР из строки «Состав пакетов», которых нет в составе пакетов по каталогу. */
    separateErs: string[];
}

/** Непустые строки пункта спецификации. Пункта нет или он без текста — пустой список. */
export const specificationLines = (
    items: readonly SpecificationRow[] | undefined,
    code: string,
): string[] => {
    const value = items?.find(item => item.code === code)?.value;
    return (typeof value === 'string' ? value : '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
};

const normalize = (text: string): string =>
    text.replace(/\s+/g, ' ').trim().toLowerCase();

const isNamed = (block: ErCatalogBlock, text: string): boolean =>
    [block.name, block.title].some(
        name => Boolean(name) && normalize(String(name)) === normalize(text),
    );

/**
 * Форма договора склеивает названия пакетов через запятую, страница варианта
 * кладёт их построчно. Каждое название начинается со слова «Пакет», поэтому
 * запятая внутри названия его не рвёт.
 */
const packetNamesOf = (items: readonly SpecificationRow[]): string[] =>
    specificationLines(
        items,
        ContractSpecificationCodeEnum.IERS_PACKETS,
    ).flatMap(line =>
        line
            .split(/,\s*(?=Пакет)/)
            .map(name => name.trim())
            .filter(Boolean),
    );

/**
 * Пакеты ЭР из спецификации, каждый со своим составом.
 *
 * Состав берётся из каталога: конструктор присылает название пакета без
 * входящих в него энциклопедий, поэтому строка «Состав пакетов» приходит
 * пустой. Легаси-клиенты её заполняют всеми ЭР с нулевым весом, а нулевой вес в
 * каталоге есть и у отдельных ЭР. Приписать такую строку пакету нельзя: чего нет
 * в его составе по каталогу, отдаётся в `separateErs`.
 */
export const readErPackets = (
    items: readonly SpecificationRow[] | undefined,
    catalog: readonly ErCatalogPacket[],
): ErPacketsContent => {
    const found = packetNamesOf(items ?? []).map(name => ({
        name,
        ers: catalog.find(packet => isNamed(packet, name))?.ers ?? [],
    }));
    const rest = specificationLines(
        items,
        ContractSpecificationCodeEnum.IERS_IN_PACKETS,
    ).filter(
        text => !found.some(packet => packet.ers.some(er => isNamed(er, text))),
    );

    return {
        packets: found.map(({ name, ers }) => ({
            name,
            ers: ers.map(er => er.name),
        })),
        separateErs: rest,
    };
};
