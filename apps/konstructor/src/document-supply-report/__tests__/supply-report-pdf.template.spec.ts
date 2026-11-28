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
import { collectTexts } from '../../offer-pdf/__tests__/helpers/react-pdf.mock';
import { createSupplyReportTemplateDataFixture } from './fixtures/supply-report-dto.fixture';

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
                complect_lt_left: '',
                complect_lt_right: '',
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

    it('«undefined» и «[object Object]» в тексте нет', () => {
        const text = textOf(data);

        expect(text).not.toContain('undefined');
        expect(text).not.toContain('[object');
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
