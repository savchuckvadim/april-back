import {
    garantRow,
    garantSection,
    generalSetsOf,
    JURIST,
    LEGAL_TECH,
    OFFICE,
    variantOf,
} from '../../../contract/generate/__tests__/fixtures/contract-request.fixture';
import {
    ContractSpecificationCodeEnum,
    type ContractSpecificationDto,
} from '../../dto/specification/specification.dto';
import { ALTERNATIVE_ROW_TYPE } from '../../product-rows/product-set-marks.util';
import {
    complectSpecificationOf,
    hasCommonLt,
    rowOfSection,
    saleGoodsOf,
    splitComplectsOf,
    unsplitLtServices,
    variantSpecificationOf,
} from '../sale-set.util';
import { readLtPaidPackets } from '../specification-lt.util';

/** Значение пункта спецификации строками, без пустых. */
const linesOf = (
    { items }: ContractSpecificationDto,
    code: string,
): string[] => {
    const value = items.find(item => String(item.code) === code)?.value;
    return (typeof value === 'string' ? value : '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
};

const { COMPLECT_NAME, IBLOCKS, LT_FREE_SERVICES, PK } =
    ContractSpecificationCodeEnum;

describe('saleGoodsOf: товары набора', () => {
    const rows = [OFFICE, JURIST].map(content => garantRow(content));

    it('свёрнутый набор: в rows одна итоговая строка, товары приходят из набора', () => {
        const goods = saleGoodsOf({
            rows: [rows[0]],
            sets: generalSetsOf(rows, true),
        });

        expect(goods.rows.map(row => row.name)).toEqual([
            OFFICE.title,
            JURIST.title,
        ]);
        expect(goods.isCollapsed).toBe(true);
    });

    it('в rows перечислены все товары: их порядок и остаётся, набор свёрнут или нет', () => {
        const [office, jurist] = rows;
        const goodsOf = (isCollapsed: boolean) =>
            saleGoodsOf({
                rows: [jurist, office],
                sets: generalSetsOf([office, jurist], isCollapsed),
            });

        expect(goodsOf(false)).toEqual({
            rows: [jurist, office],
            isCollapsed: false,
        });
        expect(goodsOf(true)).toEqual({
            rows: [jurist, office],
            isCollapsed: true,
        });
    });

    it('наборов в запросе нет: строки запроса, сравнения среди них не остаётся', () => {
        const alternative = { ...rows[1], type: ALTERNATIVE_ROW_TYPE };

        const goods = saleGoodsOf({ rows: [rows[0], alternative] });

        expect(goods).toEqual({ rows: [rows[0]], isCollapsed: false });
    });
});

describe('комплекты набора', () => {
    it('раскладываются, когда их два и больше', () => {
        const sections = [OFFICE, JURIST].map(garantSection);

        expect(splitComplectsOf({ complects: sections })).toEqual(sections);
        expect(splitComplectsOf({ complects: [sections[0]] })).toEqual([]);
        expect(splitComplectsOf({})).toEqual([]);
    });

    it('строка цены находится по rowIndex; прежний фронт его не присылает', () => {
        const rows = [OFFICE, JURIST].map(content => garantRow(content));

        expect(rowOfSection(garantSection(JURIST, 1), rows)).toBe(rows[1]);
        expect(rowOfSection(garantSection(JURIST), rows)).toBeUndefined();
    });

    it('Legal Tech без деления отдаётся одним списком, с делением его тут нет', () => {
        const section = garantSection(LEGAL_TECH);
        const lt = {
            freePacket: 'Малый пакет',
            freeServices: LEGAL_TECH.legalTech!,
            paidPacket: '',
            paidServices: [],
        };

        expect(unsplitLtServices(section)).toEqual(LEGAL_TECH.legalTech);
        expect(unsplitLtServices({ ...section, lt })).toEqual([]);
    });
});

describe('Legal Tech описан на весь набор', () => {
    const lt = {
        freePacket: 'Малый пакет',
        freeServices: LEGAL_TECH.legalTech!,
        paidPacket: '',
        paidServices: [],
    };
    const sections = [OFFICE, LEGAL_TECH].map(garantSection);

    it('деление есть у варианта, у комплектов нет: так шлёт прежний фронт', () => {
        expect(hasCommonLt({ lt, complects: sections })).toBe(true);
    });

    it('деление есть у комплектов, его нет совсем или комплект один', () => {
        const divided = sections.map(section => ({ ...section, lt }));

        expect(hasCommonLt({ lt, complects: divided })).toBe(false);
        expect(hasCommonLt({ complects: sections })).toBe(false);
        expect(hasCommonLt({ lt, complects: [sections[0]] })).toBe(false);
    });
});

describe('спецификация из данных самого набора', () => {
    const variant = variantOf('Холдинг', [OFFICE, JURIST], {
        contractSpecificationState: undefined,
    });

    it('вариант: своё название, без него названия комплектов', () => {
        const own = variantSpecificationOf(variant, [variant.title]);

        expect(linesOf(own, COMPLECT_NAME)).toEqual(['Холдинг']);
        expect(linesOf(variantSpecificationOf(variant), COMPLECT_NAME)).toEqual(
            [OFFICE.title, JURIST.title],
        );
    });

    it('комплект: наполнение и консалтинг только его', () => {
        const [office, jurist] = variant.complects!.map(section =>
            complectSpecificationOf(section, variant),
        );

        expect(linesOf(office, COMPLECT_NAME)).toEqual([OFFICE.title]);
        expect(linesOf(office, IBLOCKS)).toEqual(OFFICE.npa);
        expect(linesOf(office, PK)).toEqual([]);
        expect(linesOf(jurist, IBLOCKS)).toEqual(JURIST.npa);
        expect(linesOf(jurist, PK)).toEqual(JURIST.consulting);
    });

    it('комплект: бесплатный и платный Legal Tech из его раздела', () => {
        const section = {
            ...garantSection(LEGAL_TECH, 0),
            lt: {
                freePacket: 'Малый пакет',
                freeServices: ['Сутяжник'],
                paidPacket: 'Средний пакет',
                paidServices: ['Конструктор правовых документов'],
            },
        };

        const specification = complectSpecificationOf(section, variant);

        expect(linesOf(specification, LT_FREE_SERVICES)).toEqual(['Сутяжник']);
        expect(readLtPaidPackets(specification.items)).toEqual([
            {
                name: 'Средний пакет',
                services: ['Конструктор правовых документов'],
            },
        ]);
    });
});
