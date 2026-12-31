import {
    OFFICE,
    totalOf,
} from '../../contract/generate/__tests__/fixtures/contract-request.fixture';
import type { DocumentVariantDto } from '../../document-generate/dto/document-variant/document-variant.dto';
import type { SupplyReportTemplateData } from '../services/data/supply-report-data.service';
import { createSupplyReportTemplateDataFixture } from './fixtures/supply-report-dto.fixture';
import {
    LICENCE_VARIANT,
    reportVariantOf,
    TWO_COMPLECTS,
} from './fixtures/supply-report-variants.fixture';

const dataOf = (...variants: DocumentVariantDto[]): SupplyReportTemplateData =>
    createSupplyReportTemplateDataFixture({ variants });

/** Строки таблицы: номер, товар, подпись под ним, стоимость. */
const rowsOf = ({ productRows }: SupplyReportTemplateData): unknown[][] =>
    productRows.map(row => [
        row.productNumber,
        row.complectName,
        row.complect_sup,
        row.productSum,
    ]);

/** Текст наполнения без отступов: строки, как их видит человек. */
const linesOf = (text: string): string[] =>
    text
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

const OFFICE_TITLE = 'ГАРАНТ-Профессионал. Офис';
const JURIST_TITLE = 'ГАРАНТ-Профессионал. Юрист';

describe('отчёт о поставке: один вариант', () => {
    const variant = reportVariantOf('Основной', [OFFICE]);

    it('вариант с одним комплектом: отчёт тот же, что без вариантов', () => {
        const plain = createSupplyReportTemplateDataFixture({
            contractType: variant.contractType,
            contract: variant.contract,
            supply: variant.supply,
            arows: variant.rows,
            total: variant.total,
            contractSpecificationState: variant.contractSpecificationState,
        });

        expect(dataOf(variant)).toEqual(plain);
    });

    it('спецификации в запросе нет: наполнение собрано из самого варианта', () => {
        const own = dataOf({
            ...variant,
            contractSpecificationState: undefined,
        });

        expect(own.complect_fields_left).toBe(
            dataOf(variant).complect_fields_left,
        );
    });

    it('набор одной строкой: в отчёте все его товары', () => {
        const collapsed = reportVariantOf('Набор', [OFFICE], { show: true });
        const data = dataOf({
            ...collapsed,
            rows: [totalOf(collapsed.rows, 'Набор целиком')],
        });

        expect(rowsOf(data)).toEqual([
            [1, OFFICE_TITLE, 'Интернет 3 ОД', '112800.00'],
        ]);
    });
});

describe('отчёт о поставке: набор из нескольких комплектов', () => {
    const data = dataOf(TWO_COMPLECTS);

    it('товары одной таблицей, без названия варианта', () => {
        expect(rowsOf(data)).toEqual([
            [1, OFFICE_TITLE, 'Интернет 3 ОД', '112800.00'],
            [2, JURIST_TITLE, 'Интернет 5 ОД', '141600.00'],
        ]);
        expect(data.totalData.contract_total_sum).toBe('254400.00');
        expect(data.prepayment_quantity).toBe(12);
    });

    it('наполнение каждого комплекта под его названием и поставкой', () => {
        expect(linesOf(data.complect_fields_left)).toEqual([
            `${OFFICE_TITLE}, Интернет 3 ОД:`,
            'Законодательство России',
            'Региональное законодательство',
            'Энциклопедия решений. Налоги',
            `${JURIST_TITLE}, Интернет 5 ОД:`,
            'Законодательство России',
            'Судебная практика',
        ]);
        expect(data.complect_pk).toContain(
            `${JURIST_TITLE}, Интернет 5 ОД: Горячая линия`,
        );
    });

    it('Legal Tech комплекта: свои бесплатные и платные пакеты', () => {
        const [office, jurist] = TWO_COMPLECTS.complects ?? [];
        const withLt = dataOf({
            ...TWO_COMPLECTS,
            complects: [
                office,
                {
                    ...jurist,
                    lt: {
                        freePacket: 'Малый',
                        freeServices: ['Сутяжник'],
                        paidPackets: [
                            { name: 'Расширенный', services: ['Экспресс'] },
                        ],
                    },
                },
            ] as DocumentVariantDto['complects'],
        });

        // у комплекта без Legal Tech подписи нет
        expect(linesOf(withLt.complect_lt_left)).toEqual([
            `${JURIST_TITLE}, Интернет 5 ОД:`,
            'Бесплатный LT Малый:',
            'Сутяжник',
        ]);
        expect(linesOf(withLt.complect_lt_right)).toEqual([
            `${JURIST_TITLE}, Интернет 5 ОД:`,
            'Платный Пакет Legal Tech Расширенный:',
            'Экспресс',
        ]);
    });
});

describe('отчёт о поставке: несколько вариантов', () => {
    const data = dataOf(TWO_COMPLECTS, LICENCE_VARIANT);

    it('товары под названием варианта, нумерация сквозная', () => {
        expect(rowsOf(data)).toEqual([
            [
                '',
                'Офис и юрист',
                'Договор услуг, 12 месяцев, 21200.00 руб. в месяц, всего 254400.00 руб.',
                '',
            ],
            [1, OFFICE_TITLE, 'Интернет 3 ОД', '112800.00'],
            [2, JURIST_TITLE, 'Интернет 5 ОД', '141600.00'],
            [
                '',
                'Лицензия',
                'Абонентский договор, 6 месяцев, 6200.00 руб. в месяц, всего 37200.00 руб.',
                '',
            ],
            [3, 'ГАРАНТ-Профессионал. Legal Tech', 'Интернет 5 ОД', '37200.00'],
        ]);
    });

    it('итоги общие, разные договор и срок подписаны вариантом', () => {
        expect(data.totalData.contract_total_sum).toBe('291600.00');
        expect(data.totalData.total_month_sum).toBe('27400.00');
        expect(data.total_sum).toBe(291600);
        expect(data.prepayment_quantity).toBe('Офис и юрист: 12; Лицензия: 6');
        expect(data.contract_type).toBe(
            'Офис и юрист: Договор услуг; Лицензия: Абонентский договор',
        );
        expect(data.totalData.total_product_name).toBe(
            `Офис и юрист: ${OFFICE_TITLE} + ${JURIST_TITLE}; Лицензия: ГАРАНТ-Профессионал. Legal Tech`,
        );
    });

    it('наполнение: вариант и комплект в подписи', () => {
        const titles = data.sets.flatMap(set =>
            set.contents.map(({ title }) => title),
        );

        expect(titles).toEqual([
            `Офис и юрист. ${OFFICE_TITLE}, Интернет 3 ОД`,
            `Офис и юрист. ${JURIST_TITLE}, Интернет 5 ОД`,
            'Лицензия',
        ]);
        expect(data.complect_lt_left).toContain('Лицензия:\nБесплатный LT');
    });

    it('договор и срок одинаковые: печатаются один раз', () => {
        const same = dataOf(
            TWO_COMPLECTS,
            reportVariantOf('Ещё один', [OFFICE]),
        );

        expect(same.contract_type).toBe('Договор услуг');
        expect(same.prepayment_quantity).toBe(12);
        expect(same.totalData.total_prepayment_quantity_string).toBe(
            '12 месяцев',
        );
    });
});
