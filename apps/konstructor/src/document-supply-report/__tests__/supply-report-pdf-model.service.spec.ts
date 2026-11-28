import { SupplyReportPdfModelService } from '../direct-pdf/services/supply-report-pdf-model.service';
import { createSupplyReportTemplateDataFixture } from './fixtures/supply-report-dto.fixture';

const WITH_RQ = 'april-garant.bitrix24.ru';
const WITHOUT_RQ = 'gsr.bitrix24.ru';

const labelsOf = (
    fields: Array<{ label: string | null }>,
): Array<string | null> => fields.map(field => field.label);

const valueOf = (
    fields: Array<{ label: string | null; value: string }>,
    label: string | null,
): string | undefined => fields.find(field => field.label === label)?.value;

describe('SupplyReportPdfModelService', () => {
    const service = new SupplyReportPdfModelService();
    const data = createSupplyReportTemplateDataFixture();

    it('разделы идут в порядке Word-шаблона', () => {
        const model = service.build(data, WITH_RQ);

        expect(model.title).toBe('Отчёт о продаже');
        expect([
            model.sale.title,
            model.client.title,
            model.contract.title,
            model.products.title,
            model.content.title,
            model.contacts.title,
            model.notes.title,
        ]).toEqual([
            'Продажа и поставка',
            'Клиент',
            'Договор и счёт',
            'Комплект и стоимость',
            'Наполнение',
            'Контакты',
            'Описание ситуации, примечания',
        ]);
    });

    it('продажа и поставка: даты, менеджер, источник, регион, Битрикс ID', () => {
        const { sale } = service.build(data, WITH_RQ);

        expect(labelsOf(sale.fields)).toEqual([
            'Продажа',
            'Клиент ждёт звонка',
            'Поставка',
            'Менеджер',
            'Автор заявки',
            'Источник',
            'Регион',
            'Битрикс ID',
            'Поставщик',
        ]);
        expect(valueOf(sale.fields, 'Продажа')).toBe('2 ноября 2026 г.');
        expect(valueOf(sale.fields, 'Менеджер')).toBe('Соколов Дмитрий');
        expect(valueOf(sale.fields, 'Битрикс ID')).toBe('10500');
    });

    it('значения без перевода строки на конце', () => {
        const model = service.build(data, WITH_RQ);
        const all = [
            ...model.sale.fields,
            ...model.client.fields,
            ...model.contract.fields,
        ];

        for (const field of all) {
            expect(field.value).toBe(field.value.trimEnd());
        }
    });

    it('клиент: подпись адреса внутри значения, реквизиты только у порталов с блоком', () => {
        const withRq = service.build(data, WITH_RQ).client;
        const withoutRq = service.build(data, WITHOUT_RQ).client;

        expect(valueOf(withRq.fields, null)).toBe(
            'Фактический адрес: 344000, Ростов-на-Дону, пр. Образцовый, 5',
        );
        expect(valueOf(withRq.fields, 'Реквизиты')).toContain('Тест-Банк');
        expect(labelsOf(withoutRq.fields)).not.toContain('Реквизиты');
    });

    it('договор и счёт: срок действия одной строкой, период в подарок без подписи', () => {
        const { contract } = service.build(data, WITH_RQ);

        expect(valueOf(contract.fields, 'Срок действия')).toBe(
            'с 1 ноября 2026 г. по 31 октября 2027 г.',
        );
        expect(valueOf(contract.fields, null)).toContain('Период в подарок');
        expect(valueOf(contract.fields, 'Дата оплаты')).toBe(
            '3 ноября 2026 г.',
        );
    });

    it('необязательные поля без значения в модель не попадают, обязательные остаются', () => {
        const model = service.build(
            {
                ...data,
                client_company_primary_address: '',
                present_period: '',
                region: '',
                companyItems: {},
                dealItems: {},
                supplyReportItems: {},
            },
            WITHOUT_RQ,
        );

        expect(labelsOf(model.sale.fields)).toEqual([
            'Продажа',
            'Клиент ждёт звонка',
            'Поставка',
            'Менеджер',
            'Битрикс ID',
            'Поставщик',
        ]);
        expect(model.client.fields.map(field => field.label)).toEqual([
            'Организация',
            'ИНН',
        ]);
        expect(valueOf(model.sale.fields, 'Продажа')).toBe('');
        expect(labelsOf(model.contract.fields)).not.toContain(null);
    });

    it('таблица товаров и итоги', () => {
        const { products } = service.build(data, WITH_RQ);

        expect(products.rows).toHaveLength(3);
        expect(products.rows[0]).toEqual({
            number: '1',
            name: 'Гарант-Главный Бухгалтер',
            supply: 'Проксима 5 ОД',
            defaultPrice: '36511.00',
            price: '36511.00',
            quantity: '1',
            measure: 'мес.',
            sum: '36511.00',
        });
        expect(products.rows[1].supply).toBe('');
        expect(products.totals).toEqual([
            {
                label: 'Итого стоимость в месяц',
                value: '56486.66',
                strong: false,
            },
            { label: 'Срок аванса (мес.)', value: '1', strong: false },
            { label: 'Итого стоимость', value: '56486.66', strong: true },
        ]);
    });

    it('наполнение: правовая поддержка и две колонки, LT-сервисы', () => {
        const { content } = service.build(data, WITH_RQ);

        expect(content.legalSupport).toEqual({
            label: 'Правовая поддержка',
            value: 'Правовой консалтинг. Премиум',
        });
        expect(content.fields.left).toContain('Законодательство России');
        expect(content.fields.right).toContain('Архивы ГАРАНТа');
        expect(content.legalTech.left).toContain('Бесплатный LT');
        expect(content.legalTech.right).toContain('Платный Пакет Legal Tech');
    });

    it('контакты: контактное лицо и почта с подписями из значений, таблица', () => {
        const { contacts } = service.build(data, WITH_RQ);

        expect(contacts.lines).toEqual([
            'Контактное лицо по Гаранту: Орлова Анна Игоревна +7 900 000-00-01',
            'Email для интернет версии: buh@example.test',
        ]);
        expect(contacts.rows).toHaveLength(2);
        expect(contacts.rows[0]).toMatchObject({
            post: 'Главный бухгалтер',
            phone: '+7 900 000-00-01\n+7 863 000-00-02',
        });
    });

    it('контактного лица нет — строки нет, как и пустого email', () => {
        const { contacts } = service.build(
            {
                ...data,
                garant_client_assigned_name: undefined,
                garant_client_assigned_phone: undefined,
                email_garant: undefined,
            },
            WITH_RQ,
        );

        expect(contacts.lines).toEqual([]);
    });

    it('название комплекта под заголовком и описание ситуации', () => {
        const model = service.build(data, WITH_RQ);

        expect(model.subtitle).toContain('Гарант-Главный Бухгалтер +');
        expect(model.notes.text).toContain(
            'Клиент просит установить справочник',
        );
    });

    it('стиль по умолчанию — минимализм, код стиля уходит в модель', () => {
        expect(service.build(data, WITH_RQ).styleCode).toBe('minimal');
        expect(service.build(data, WITH_RQ, 'other').styleCode).toBe('other');
    });
});
