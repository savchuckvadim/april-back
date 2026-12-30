import { INFOBLOCK_GROUP_TYPE } from '../../dto/complect/complect.type';
import {
    compareComplects,
    type ComparisonSection,
    type ComparisonSide,
    type ComparisonSideGroup,
} from '../utils/complect-comparison.util';

/**
 * Сопоставление двух наполнений: одна строка на блок, пара ищется по коду и по
 * названию, пустая сторона строки — null (в таблице серая ячейка). Ложная
 * пустая сторона хуже всего: менеджер покажет клиенту, что блока нет, хотя он
 * есть. Поэтому повторы, другая группа и другой код пары проверяются отдельно.
 */
const T = INFOBLOCK_GROUP_TYPE;

/** Группа: «код» — название совпадает с кодом, «код|Название» — своё */
const group = (
    type: INFOBLOCK_GROUP_TYPE,
    ...blocks: string[]
): ComparisonSideGroup => ({
    type,
    name: `Раздел ${type}`,
    blocks: blocks.map(item => {
        const [key, name = key] = item.split('|');
        return { key, name };
    }),
});

const side = (
    groups: ComparisonSideGroup[],
    over: Partial<ComparisonSide> = {},
): ComparisonSide => ({ groups, regions: [], hasAllRegions: false, ...over });

/** Строки раздела коротко: «слева | справа», пустая сторона — «-» */
const rowsOf = (section: ComparisonSection | undefined): string[] =>
    (section?.rows ?? []).map(
        ({ left, right }) => `${left ?? '-'} | ${right ?? '-'}`,
    );

const allRows = (sections: ComparisonSection[]): string[] =>
    sections.flatMap(rowsOf);

describe('compareComplects: пары блоков', () => {
    it('общий блок стоит в одной строке, свои блоки — напротив пустой стороны', () => {
        const [npa] = compareComplects(
            side([group(T.NPA, 'rus', 'left')]),
            side([group(T.NPA, 'right', 'rus')]),
        );

        expect(rowsOf(npa)).toEqual(['rus | rus', 'left | -', '- | right']);
    });

    it('в разделе сначала общие блоки, затем только левые и только правые; порядок внутри — порядок наполнения', () => {
        const [cons] = compareComplects(
            side([group(T.CONS, 'l1', 'c1', 'l2', 'c2')]),
            side([group(T.CONS, 'r1', 'c2', 'r2', 'c1')]),
        );

        expect(rowsOf(cons)).toEqual([
            'c1 | c1',
            'c2 | c2',
            'l1 | -',
            'l2 | -',
            '- | r1',
            '- | r2',
        ]);
    });

    it('у каждой стороны своё название блока: Искра на 20 и на 50 запросов — одна строка', () => {
        const [lt] = compareComplects(
            side([group(T.LT, 'iskra|Искра (20 запросов)')]),
            side([group(T.LT, 'iskra|Искра (50 запросов)')]),
        );

        expect(rowsOf(lt)).toEqual([
            'Искра (20 запросов) | Искра (50 запросов)',
        ]);
    });

    it('один блок в разных группах у сторон — одна строка в разделе левой стороны, вторая группа пустой раздел не даёт', () => {
        const sections = compareComplects(
            side([group(T.FREE, 'hotline')]),
            side([group(T.CONSULTING, 'hotline')]),
        );

        expect(sections).toHaveLength(1);
        expect(sections[0].name).toBe('Раздел free');
        expect(rowsOf(sections[0])).toEqual(['hotline | hotline']);
    });

    it('разные коды с одним названием — пара: пробелы и регистр не мешают', () => {
        const sections = compareComplects(
            side([group(T.CONS, 'a1|Библиотека  Бухгалтера ')]),
            side([group(T.CONS, 'b7|библиотека бухгалтера')]),
        );

        expect(allRows(sections)).toEqual([
            'Библиотека  Бухгалтера  | библиотека бухгалтера',
        ]);
    });

    it('совпадение кода важнее совпадения названия', () => {
        const sections = compareComplects(
            side([group(T.CONS, 'x|Общее название')]),
            side([group(T.CONS, 'y|Общее название'), group(T.LT, 'x|Другое')]),
        );

        expect(allRows(sections)).toEqual([
            'Общее название | Другое',
            '- | Общее название',
        ]);
    });

    it('повтор блока внутри стороны строк не добавляет: ни пустой, ни второй', () => {
        const sections = compareComplects(
            side([group(T.FREE, 'hotline'), group(T.CONSULTING, 'hotline')]),
            side([group(T.FREE, 'hotline')]),
        );

        expect(allRows(sections)).toEqual(['hotline | hotline']);
    });
});

describe('compareComplects: разделы', () => {
    it('порядок разделов — порядок групп наполнения, даже если раздел есть только справа', () => {
        const sections = compareComplects(
            side([group(T.LT, 'lt'), group(T.NPA, 'npa')]),
            side([group(T.CONS, 'cons'), group(T.ER, 'er')]),
        );

        expect(sections.map(({ name }) => name)).toEqual([
            'Раздел npa',
            'Раздел cons',
            'Раздел er',
            'Раздел lt',
        ]);
    });

    it('каждый тип группы попадает в таблицу: ни один раздел не теряется', () => {
        const types = Object.values(INFOBLOCK_GROUP_TYPE);
        const sections = compareComplects(
            side(types.map(type => group(type, `b-${type}`))),
            side([]),
        );

        expect(sections).toHaveLength(types.length);
        expect(allRows(sections)).toHaveLength(types.length);
    });

    it('пустые группы и пустые стороны разделов не дают', () => {
        expect(compareComplects(side([]), side([]))).toEqual([]);
        expect(
            compareComplects(side([group(T.NPA)]), side([group(T.LT)])),
        ).toEqual([]);
    });

    it('исходные наполнения не меняются', () => {
        const left = side([group(T.NPA, 'a', 'b', 'a')], {
            regions: ['Законодательство Москвы'],
        });
        const right = side([group(T.NPA, 'a')]);
        const before = JSON.stringify([left, right]);

        compareComplects(left, right);

        expect(JSON.stringify([left, right])).toBe(before);
    });
});

describe('compareComplects: регионы', () => {
    const IRK = 'Законодательство Иркутской области';
    const MSK = 'Законодательство Москвы';
    const ALL = 'Законодательство всех регионов России';

    it('строка на регион, вторыми в НПА; региона нет — пустая сторона', () => {
        const [npa] = compareComplects(
            side([group(T.NPA, 'rus', 'intl')], { regions: [IRK, MSK] }),
            side([group(T.NPA, 'rus', 'intl')], { regions: [MSK] }),
        );

        expect(rowsOf(npa)).toEqual([
            'rus | rus',
            `${MSK} | ${MSK}`,
            'intl | intl',
            `${IRK} | -`,
        ]);
    });

    it('все регионы у одной стороны: по одной строке у каждой, регион второй стороны не встаёт напротив пустой ячейки', () => {
        const [npa] = compareComplects(
            side([group(T.NPA, 'rus')], {
                regions: [IRK, MSK, 'Законодательство Тульской области'],
                hasAllRegions: true,
            }),
            side([group(T.NPA, 'rus')], { regions: [IRK, MSK] }),
        );

        expect(rowsOf(npa)).toEqual(['rus | rus', `${ALL} | ${IRK}, ${MSK}`]);
    });

    it('все регионы у обеих сторон — одна строка с фразой', () => {
        const all = { regions: [IRK, MSK], hasAllRegions: true };
        const sections = compareComplects(
            side([group(T.NPA, 'rus')], all),
            side([group(T.NPA, 'rus')], all),
        );

        expect(allRows(sections)).toEqual(['rus | rus', `${ALL} | ${ALL}`]);
    });

    it('у второй стороны регионов нет — фраза напротив пустой ячейки', () => {
        const sections = compareComplects(
            side([group(T.NPA, 'rus')], {
                regions: [IRK],
                hasAllRegions: true,
            }),
            side([group(T.NPA, 'rus')]),
        );

        expect(allRows(sections)).toEqual(['rus | rus', `${ALL} | -`]);
    });

    it('НПА у стороны нет — раздел с регионами появляется сам и стоит первым', () => {
        const sections = compareComplects(
            side([group(T.CONS, 'cons')], { regions: [IRK] }),
            side([group(T.CONS, 'cons')]),
        );

        expect(sections.map(({ name }) => name)).toEqual([
            'Нормативно-правовые акты',
            'Раздел cons',
        ]);
        expect(rowsOf(sections[0])).toEqual([`${IRK} | -`]);
    });
});
