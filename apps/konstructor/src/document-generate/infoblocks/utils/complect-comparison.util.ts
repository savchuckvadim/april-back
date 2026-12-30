import { INFOBLOCK_GROUP_TYPE } from '../../dto/complect/complect.type';
import { ALL_REGIONS_LEGISLATION } from './region-infoblock.util';

/** Блок одной стороны сравнения: код и название, каким он печатается в наполнении */
export interface ComparisonBlock {
    /** Код блока; у строки без кода (услуга вне каталога) — её название */
    key: string;
    name: string;
}

/** Группа наполнения одной стороны */
export interface ComparisonSideGroup {
    type: INFOBLOCK_GROUP_TYPE;
    name: string;
    blocks: ComparisonBlock[];
}

/** Наполнение одной стороны: группы без региональных блоков и регионы отдельно */
export interface ComparisonSide {
    groups: ComparisonSideGroup[];
    /** Законодательство регионов, по названию на регион */
    regions: string[];
    /** В наполнении все регионы каталога: перечня нет */
    hasAllRegions: boolean;
}

/** Строка таблицы: блок слева и справа; null — на этой стороне блока нет */
export interface ComparisonRow {
    left: string | null;
    right: string | null;
}

/** Раздел таблицы: блоки обеих сторон, затем то, что есть только слева и только справа */
export interface ComparisonSection {
    name: string;
    rows: ComparisonRow[];
}

/** Порядок разделов — тот же, в котором группы стоят в наполнении КП */
const SECTION_ORDER: readonly INFOBLOCK_GROUP_TYPE[] = [
    INFOBLOCK_GROUP_TYPE.NPA,
    INFOBLOCK_GROUP_TYPE.LA,
    INFOBLOCK_GROUP_TYPE.CONS,
    INFOBLOCK_GROUP_TYPE.SP,
    INFOBLOCK_GROUP_TYPE.FREE,
    INFOBLOCK_GROUP_TYPE.ER,
    INFOBLOCK_GROUP_TYPE.PER,
    INFOBLOCK_GROUP_TYPE.CONSULTING,
    INFOBLOCK_GROUP_TYPE.LT,
    INFOBLOCK_GROUP_TYPE.STAR,
    INFOBLOCK_GROUP_TYPE.ACADEMY,
];

/** Название раздела региональных блоков, когда своей группы НПА у стороны нет */
const NPA_SECTION_NAME = 'Нормативно-правовые акты';
/** Ключ общей региональной строки: у кого-то из сторон все регионы */
const REGIONS_KEY = 'regions';

const normalizedName = (name: string): string =>
    name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Региональные строки стороны. Обычно по строке на регион: видно, какого
 * региона у другой стороны нет. Если хотя бы у одной стороны все регионы
 * России (`collapse`), у каждой строка одна: иначе регион второй стороны
 * встал бы напротив пустой ячейки, хотя у первой он есть.
 */
const regionBlocks = (
    { regions, hasAllRegions }: ComparisonSide,
    collapse: boolean,
): ComparisonBlock[] => {
    if (regions.length === 0) return [];
    if (collapse) {
        const name = hasAllRegions
            ? ALL_REGIONS_LEGISLATION
            : regions.join(', ');
        return [{ key: REGIONS_KEY, name }];
    }
    // код корневого блока reg у разных регионов один, поэтому ключ — название
    return regions.map(name => ({
        key: `${REGIONS_KEY}:${normalizedName(name)}`,
        name,
    }));
};

/** Группы стороны с региональными строками: они идут вторыми в НПА, как в наполнении */
const withRegions = (
    side: ComparisonSide,
    collapse: boolean,
): ComparisonSideGroup[] => {
    const regions = regionBlocks(side, collapse);
    if (regions.length === 0) return side.groups;
    const npa = side.groups.find(
        group => group.type === INFOBLOCK_GROUP_TYPE.NPA,
    );
    if (!npa) {
        return [
            {
                type: INFOBLOCK_GROUP_TYPE.NPA,
                name: NPA_SECTION_NAME,
                blocks: regions,
            },
            ...side.groups,
        ];
    }
    const [first, ...rest] = npa.blocks;
    const blocks = first ? [first, ...regions, ...rest] : regions;
    return side.groups.map(group =>
        group === npa ? { ...npa, blocks } : group,
    );
};

const isSameBlock = (a: ComparisonBlock, b: ComparisonBlock): boolean =>
    a.key === b.key || normalizedName(a.name) === normalizedName(b.name);

/**
 * Стороны без повторов: услуга, которая стоит в двух группах (горячая линия в
 * бесплатных и в консалтинге), сравнивается один раз.
 */
const uniqueBlocks = (
    groups: readonly ComparisonSideGroup[],
): ComparisonSideGroup[] => {
    const seen: ComparisonBlock[] = [];
    return groups.map(group => ({
        ...group,
        blocks: group.blocks.filter(block => {
            if (seen.some(item => isSameBlock(item, block))) return false;
            seen.push(block);
            return true;
        }),
    }));
};

interface SectionDraft {
    name: string;
    both: ComparisonRow[];
    leftOnly: ComparisonRow[];
    rightOnly: ComparisonRow[];
}

/** Пара блоку: сначала по коду, затем по названию (одна услуга под разными кодами) */
const pairOf = (
    block: ComparisonBlock,
    candidates: ReadonlySet<ComparisonBlock>,
): ComparisonBlock | undefined => {
    const list = [...candidates];
    return (
        list.find(item => item.key === block.key) ??
        list.find(item => isSameBlock(item, block))
    );
};

/**
 * Сопоставление двух наполнений по разделам. Блок ищется у другой стороны во
 * всех группах: одна и та же услуга бывает разложена у комплектов по разным
 * группам, и её строка всё равно одна, в разделе левой стороны. Внутри
 * раздела сначала общие блоки, затем только левые и только правые: отличия
 * собраны вместе. Разделов без строк нет.
 */
export const compareComplects = (
    left: ComparisonSide,
    right: ComparisonSide,
): ComparisonSection[] => {
    const collapse = left.hasAllRegions || right.hasAllRegions;
    const leftGroups = uniqueBlocks(withRegions(left, collapse));
    const rightGroups = uniqueBlocks(withRegions(right, collapse));

    const sections = new Map<INFOBLOCK_GROUP_TYPE, SectionDraft>();
    const sectionOf = ({ type, name }: ComparisonSideGroup): SectionDraft => {
        const existing = sections.get(type);
        if (existing) return existing;
        const created = { name, both: [], leftOnly: [], rightOnly: [] };
        sections.set(type, created);
        return created;
    };

    const unpaired = new Set(rightGroups.flatMap(group => group.blocks));
    for (const group of leftGroups) {
        for (const block of group.blocks) {
            const pair = pairOf(block, unpaired);
            if (pair) {
                unpaired.delete(pair);
                sectionOf(group).both.push({
                    left: block.name,
                    right: pair.name,
                });
            } else {
                sectionOf(group).leftOnly.push({
                    left: block.name,
                    right: null,
                });
            }
        }
    }
    for (const group of rightGroups) {
        for (const block of group.blocks) {
            if (!unpaired.has(block)) continue;
            sectionOf(group).rightOnly.push({ left: null, right: block.name });
        }
    }

    return SECTION_ORDER.flatMap(type => {
        const draft = sections.get(type);
        if (!draft) return [];
        const { name, both, leftOnly, rightOnly } = draft;
        return [{ name, rows: [...both, ...leftOnly, ...rightOnly] }];
    });
};
