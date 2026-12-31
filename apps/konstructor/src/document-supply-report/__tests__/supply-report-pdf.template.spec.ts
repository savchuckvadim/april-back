jest.mock('@react-pdf/renderer', () =>
    jest
        .requireActual<
            typeof import('../../offer-pdf/__tests__/helpers/react-pdf.mock')
        >('../../offer-pdf/__tests__/helpers/react-pdf.mock')
        .createReactPdfMock(),
);

import { SupplyReportPdfModelService } from '../direct-pdf/services/supply-report-pdf-model.service';
import { renderSupplyReportPdf } from '../direct-pdf/supply-report-pdf.template';
import {
    findSupplyReportPdfStyle,
    SUPPLY_REPORT_PDF_MINIMAL_STYLE,
} from '../direct-pdf/style/supply-report-pdf-style.registry';
import type { SupplyReportTemplateData } from '../services/data/supply-report-data.service';
import {
    expandHost,
    flattenHost,
    hostText,
    type HostNode,
} from '../../offer-pdf/__tests__/helpers/host-tree';
import { collectTexts } from '../../offer-pdf/__tests__/helpers/react-pdf.mock';
import { createSupplyReportTemplateDataFixture } from './fixtures/supply-report-dto.fixture';
import {
    LICENCE_VARIANT,
    TWO_COMPLECTS,
} from './fixtures/supply-report-variants.fixture';

const WITH_RQ = 'april-garant.bitrix24.ru';

const textOf = (data: SupplyReportTemplateData, domain = WITH_RQ): string =>
    collectTexts(
        renderSupplyReportPdf(
            new SupplyReportPdfModelService().build(data, domain),
        ),
    ).join('\n');

describe('PDF-шаблон отчёта о поставке', () => {
    const data = createSupplyReportTemplateDataFixture();

    it('печатает заголовок, разделы и поля в порядке Word-шаблона', () => {
        const text = textOf(data);
        const order = [
            'Отчёт о продаже',
            'Продажа и поставка',
            'Клиент',
            'Договор и счёт',
            'Комплект и стоимость',
            'Наполнение',
            'Контакты',
            'Описание ситуации, примечания',
        ].map(title => text.indexOf(title));

        expect(order.every(position => position >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it('поля продажи, клиента и договора со значениями', () => {
        const text = textOf(data);

        for (const expected of [
            'Продажа',
            '2 ноября 2026 г.',
            'Соколов Дмитрий',
            'Общество с ограниченной ответственностью «Ромашка-Юг»',
            '6100000001',
            'Фактический адрес: 344000',
            'Реквизиты',
            'Тест-Банк',
            '15 от 02.11.2026',
            'На подписи у клиента',
            'с 1 ноября 2026 г. по 31 октября 2027 г.',
            'Период в подарок',
        ]) {
            expect(text).toContain(expected);
        }
    });

    it('таблица товаров: шапка, строки, вид размещения, итоги', () => {
        const text = textOf(data);

        for (const expected of [
            'Товар',
            'Прайс',
            'Стоимость',
            'Гарант-Главный Бухгалтер',
            'Проксима 5 ОД',
            'Система торговых аналитических решений',
            '36511.00',
            'Итого стоимость в месяц',
            'Срок аванса (мес.)',
            'Итого стоимость',
            '56486.66',
        ]) {
            expect(text).toContain(expected);
        }
    });

    it('наполнение, LT-сервисы и контакты', () => {
        const text = textOf(data);

        for (const expected of [
            'Правовая поддержка',
            'Законодательство России',
            'LT-сервисы',
            'Платный Пакет Legal Tech Расширенный',
            'Контактное лицо по Гаранту: Орлова Анна Игоревна',
            'Email для интернет версии: buh@example.test',
            'ФИО, должность',
            'Тестов Пётр Сергеевич',
            'Клиент просит установить справочник',
        ]) {
            expect(text).toContain(expected);
        }
    });

    it('номер страницы печатается динамическим текстом', () => {
        expect(textOf(data)).toContain('Стр. 1 из 1');
    });

    it('пустые блоки не печатаются: LT, контакты, примечания, реквизиты', () => {
        const text = textOf(
            {
                ...data,
                sets: data.sets.map(set => ({
                    ...set,
                    contents: set.contents.map(content => ({
                        ...content,
                        ltFree: '',
                        ltPaid: '',
                    })),
                })),
                garant_client_assigned_name: undefined,
                email_garant: undefined,
                contacts: [],
                supplyReportItems: {},
            },
            'gsr.bitrix24.ru',
        );

        expect(text).not.toContain('LT-сервисы');
        expect(text).not.toContain('Контакты');
        expect(text).not.toContain('Описание ситуации');
        expect(text).not.toContain('Реквизиты');
        expect(text).not.toContain('ФИО, должность');
    });

    it('несколько вариантов: название варианта раньше его товаров, наполнение у каждого комплекта', () => {
        const text = textOf(
            createSupplyReportTemplateDataFixture({
                variants: [TWO_COMPLECTS, LICENCE_VARIANT],
            }),
        );
        const table = text.slice(
            text.indexOf('Комплект и стоимость'),
            text.indexOf('Наполнение'),
        );
        const order = [
            'Офис и юрист',
            'ГАРАНТ-Профессионал. Офис',
            'ГАРАНТ-Профессионал. Юрист',
            'Лицензия',
            'Абонентский договор, 6 месяцев',
            'ГАРАНТ-Профессионал. Legal Tech',
            'Итого стоимость',
            '291600.00',
        ].map(part => table.indexOf(part));

        expect(order.every(position => position >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(text.match(/Наполнение: /g)).toHaveLength(3);
        expect(text).not.toContain('undefined');
    });

    it('«undefined» и «[object Object]» в тексте нет', () => {
        const text = textOf(data);

        expect(text).not.toContain('undefined');
        expect(text).not.toContain('[object');
    });
});

describe('верхний ряд отчёта: две колонки', () => {
    const data = createSupplyReportTemplateDataFixture();

    const modelOf = (over: Partial<SupplyReportTemplateData> = {}) =>
        new SupplyReportPdfModelService().build({ ...data, ...over }, WITH_RQ);

    const nodesOf = (model: ReturnType<typeof modelOf>): HostNode[] =>
        flattenHost(expandHost(renderSupplyReportPdf(model)));

    const styleOf = (node: HostNode): Record<string, unknown> =>
        Object.assign({}, ...[node.props.style].flat()) as Record<
            string,
            unknown
        >;

    /** Самый внутренний ряд, в котором стоят оба раздела. */
    const topRowOf = (nodes: HostNode[]): HostNode => {
        const row = nodes
            .filter(
                node =>
                    styleOf(node).flexDirection === 'row' &&
                    hostText(node).includes('Продажа и поставка') &&
                    hostText(node).includes('Договор и счёт'),
            )
            .pop();
        if (!row) throw new Error('верхнего ряда нет');
        return row;
    };

    const columnsOf = (nodes: HostNode[]): HostNode[] =>
        flattenHost(topRowOf(nodes).children).filter(
            node => styleOf(node).width === '48%',
        );

    const headingsOf = (node: HostNode): string[] =>
        [
            'Продажа и поставка',
            'Клиент',
            'Договор и счёт',
            'Комплект и стоимость',
        ].filter(title =>
            flattenHost(node.children).some(
                child => child.type === 'TEXT' && hostText(child) === title,
            ),
        );

    it('слева продажа и клиент, справа договор, остальное ниже ряда', () => {
        const columns = columnsOf(nodesOf(modelOf()));

        expect(columns.map(headingsOf)).toEqual([
            ['Продажа и поставка', 'Клиент'],
            ['Договор и счёт'],
        ]);
    });

    it('правая колонка держится справа и без левой: на следующем листе', () => {
        const [left, right] = columnsOf(nodesOf(modelOf()));

        expect(styleOf(left).marginLeft).toBeUndefined();
        expect(styleOf(right).marginLeft).toBe('auto');
    });

    it('в ряду стоят все поля трёх разделов, порядок прежний', () => {
        const model = modelOf();
        const [left, right] = columnsOf(nodesOf(model));
        const fieldTexts = (column: HostNode): string[] =>
            flattenHost(column.children)
                .filter(node => styleOf(node).flexDirection === 'row')
                .map(hostText);
        const expected = (
            fields: Array<{ label: string | null; value: string }>,
        ): string[] =>
            fields.map(field => `${field.label ?? ''}${field.value}`);

        expect(fieldTexts(left)).toEqual(
            expected([...model.sale.fields, ...model.client.fields]),
        );
        expect(fieldTexts(right)).toEqual(expected(model.contract.fields));
    });

    it('место под подпись держит отступ значения, с подписью и без неё', () => {
        const [, right] = columnsOf(nodesOf(modelOf()));
        const nodes = flattenHost(right.children);
        const label = nodes.find(
            node => node.type === 'TEXT' && hostText(node) === 'Срок действия',
        );
        const values = nodes.filter(
            node =>
                node.type === 'TEXT' &&
                /^(с 1 ноября|Период в подарок)/.test(hostText(node)),
        );
        const width = label ? Number(styleOf(label).width) : 0;

        expect(width).toBeGreaterThan(0);
        expect(label && styleOf(label).marginRight).toBe(-width);
        expect(values.map(node => styleOf(node).marginLeft)).toEqual([
            width,
            width,
        ]);
    });

    it('короткая строка неделима, длинный текст делится между листами', () => {
        const long = 'Клиент просит установить справочник. '.repeat(40).trim();
        const nodes = nodesOf(
            modelOf({ companyItems: { supply_information: long } }),
        );
        const rowWith = (text: string): HostNode | undefined =>
            nodes
                .filter(
                    node =>
                        styleOf(node).flexDirection === 'row' &&
                        hostText(node).startsWith(text),
                )
                .pop();

        expect(rowWith('Что известно')?.props.wrap).toBe(true);
        expect(hostText(rowWith('Что известно') ?? '')).toContain(long);
        expect(rowWith('ИНН')?.props.wrap).toBe(false);
    });
});

describe('реестр стилей PDF-отчёта', () => {
    it('неизвестный и пустой код дают стиль по умолчанию', () => {
        expect(findSupplyReportPdfStyle('нет такого')).toBe(
            SUPPLY_REPORT_PDF_MINIMAL_STYLE,
        );
        expect(findSupplyReportPdfStyle(null)).toBe(
            SUPPLY_REPORT_PDF_MINIMAL_STYLE,
        );
        expect(findSupplyReportPdfStyle('minimal')).toBe(
            SUPPLY_REPORT_PDF_MINIMAL_STYLE,
        );
    });
});
