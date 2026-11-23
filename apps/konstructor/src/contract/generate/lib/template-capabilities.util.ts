import {
    stripPhpTagDollars,
    TEMPLATE_TEXT_PARTS,
} from './template-dollar.util';

/** Какие циклы содержит шаблон договора. */
export interface ContractTemplateCapabilities {
    /** Есть `{#specifications}`: шаблон печатает несколько спецификаций. */
    supportsSpecifications: boolean;
    /** Есть `{#garants}`: шаблон печатает блок спецификации на каждый Гарант. */
    supportsGarants: boolean;
    /** Есть `{#products}`: шаблон печатает строки товаров таблицей. */
    supportsProductRows: boolean;
}

/** Распакованный шаблон: нужен только поиск частей по имени. */
export interface TemplateArchive {
    file(pattern: RegExp): Array<{ asText(): string }>;
}

const PARAGRAPH = /<w:p[\s>][\s\S]*?<\/w:p>/g;
const TEXT_RUN = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g;

const ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
};

const decodeEntities = (text: string): string =>
    text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
        if (code.startsWith('#x') || code.startsWith('#X')) {
            return String.fromCodePoint(parseInt(code.slice(2), 16));
        }
        if (code.startsWith('#')) {
            return String.fromCodePoint(parseInt(code.slice(1), 10));
        }
        return ENTITIES[code.toLowerCase()] ?? match;
    });

/**
 * Тексты абзацев части документа. Word рвёт один тег на несколько `<w:r>`
 * (`{#spec` + `ifications}` лежат в разных фрагментах), поэтому поиск идёт по
 * склеенному тексту абзаца, а не по сырому XML.
 */
export const paragraphTexts = (xml: string): string[] => {
    const paragraphs: string[] = xml.match(PARAGRAPH) ?? [];
    return paragraphs.map(paragraph => {
        const runs: string[] = paragraph.match(TEXT_RUN) ?? [];
        const text = runs
            .map(run => decodeEntities(run.replace(/<[^>]*>/g, '')))
            .join('');
        // поля PhpWord: `${name}` — docxtemplater читает `{name}`
        return text.replace(/\$(?=\{)/g, '');
    });
};

const loopPattern = (name: string): RegExp =>
    new RegExp(`\\{\\s*#\\s*${name}\\s*\\}`);

const SPECIFICATIONS_LOOP = loopPattern('specifications');
const GARANTS_LOOP = loopPattern('garants');
const PRODUCTS_LOOP = loopPattern('products');

/** Циклы шаблона по XML его текстовых частей (документ, колонтитулы). */
export const readTemplateCapabilities = (
    xmlParts: readonly string[],
): ContractTemplateCapabilities => {
    const paragraphs = xmlParts.flatMap(part => paragraphTexts(part));
    const has = (pattern: RegExp): boolean =>
        paragraphs.some(paragraph => pattern.test(paragraph));
    return {
        supportsSpecifications: has(SPECIFICATIONS_LOOP),
        supportsGarants: has(GARANTS_LOOP),
        supportsProductRows: has(PRODUCTS_LOOP),
    };
};

/** Циклы распакованного шаблона; читает те же части, что готовит рендер. */
export const templateCapabilitiesOf = (
    zip: TemplateArchive,
): ContractTemplateCapabilities =>
    readTemplateCapabilities(
        zip
            .file(TEMPLATE_TEXT_PARTS)
            .map(part => stripPhpTagDollars(part.asText())),
    );
