import PizZip from 'pizzip';
import type { StorageService } from '@lib/core/storage';
import {
    buildSupplyReportTemplate,
    COMMON_ONLY_TAGS,
    SupplyReportTemplateVariant,
} from '../template-builder/supply-report-template.builder';
import {
    LEGACY_APRIL_GARANT_TEMPLATE_TAGS,
    LEGACY_COMMON_TEMPLATE_TAGS,
    listTemplateTags,
    readDocumentText,
} from '../template-builder/supply-report-template.tags';
import { SupplyReportTemplateService } from '../services/template/supply-report-template.service';
import { createSupplyReportTemplateDataFixture } from './fixtures/supply-report-dto.fixture';
import {
    LICENCE_VARIANT,
    TWO_COMPLECTS,
} from './fixtures/supply-report-variants.fixture';

/**
 * Новый Word-шаблон отчёта (28.11.2026): метки прежних шаблонов на месте, а
 * сборка настоящим `SupplyReportTemplateService` на правдоподобных данных не
 * оставляет в документе тегов, «undefined» и пустых блоков.
 */
const WITH_RQ = 'april-garant.bitrix24.ru';
const WITHOUT_RQ = 'gsr.bitrix24.ru';

/** Хранилище в памяти: шаблон читается по метке, готовый файл забирает тест. */
const render = async (
    variant: SupplyReportTemplateVariant,
    domain: string,
    data = createSupplyReportTemplateDataFixture(),
): Promise<string> => {
    const template = await buildSupplyReportTemplate(variant);
    let saved: Buffer | null = null;
    const storage = {
        readFile: jest.fn().mockResolvedValue(template),
        saveFile: jest.fn().mockImplementation((buffer: Buffer) => {
            saved = buffer;
            return Promise.resolve('saved.docx');
        }),
    } as unknown as StorageService;

    await new SupplyReportTemplateService(storage).createWordDocument(
        data,
        domain,
        7,
        'template.docx',
    );
    if (!saved) throw new Error('документ не сохранён');
    return readDocumentText(saved);
};

describe('шаблон отчёта о поставке: метки', () => {
    it('общий шаблон содержит все метки прежнего общего', async () => {
        const tags = listTemplateTags(
            await buildSupplyReportTemplate('common'),
        );

        const lost = LEGACY_COMMON_TEMPLATE_TAGS.filter(
            name => !tags.includes(name),
        );
        expect(lost).toEqual([]);
        expect(LEGACY_COMMON_TEMPLATE_TAGS).toHaveLength(55);
    });

    it('портальный april-garant содержит все метки прежнего портального', async () => {
        const tags = listTemplateTags(
            await buildSupplyReportTemplate('april-garant'),
        );

        const lost = LEGACY_APRIL_GARANT_TEMPLATE_TAGS.filter(
            name => !tags.includes(name),
        );
        expect(lost).toEqual([]);
        expect(LEGACY_APRIL_GARANT_TEMPLATE_TAGS).toHaveLength(48);
    });

    it('у портального нет только тех семи меток, которых не было и раньше', async () => {
        const tags = listTemplateTags(
            await buildSupplyReportTemplate('april-garant'),
        );

        for (const name of COMMON_ONLY_TAGS) {
            expect(tags).not.toContain(name);
        }
        expect(COMMON_ONLY_TAGS).toHaveLength(7);
    });

    it('каждая метка лежит в одном фрагменте текста', async () => {
        const template = await buildSupplyReportTemplate('common');
        // склеенный по абзацам текст и текст по фрагментам <w:t> должны дать
        // один и тот же набор меток
        const xml = new PizZip(template).file('word/document.xml')!.asText();
        const fragments = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
            .map(match => match[1])
            .join('\n');
        const names = new Set(
            [...fragments.matchAll(/\$\{([^}]*)\}/g)].map(match =>
                match[1].replace(/^[#/^]/, ''),
            ),
        );

        expect([...names].sort()).toEqual(listTemplateTags(template));
    });
});

describe('шаблон отчёта о поставке: сборка на данных', () => {
    it('общий шаблон: все поля подставлены, тегов и «undefined» нет', async () => {
        const text = await render('common', WITH_RQ);

        expect(text).not.toMatch(/\$\{|\{[#/^]?[A-Za-z_]+\}/);
        expect(text).not.toContain('undefined');
        expect(text).not.toContain('[object');

        for (const expected of [
            'Отчёт о продаже',
            '2 ноября 2026 г.',
            'Соколов Дмитрий',
            'Громова Елена',
            'Входящий звонок',
            'Ростовская область',
            '10500',
            'ООО «Апрель-Тест»',
            'Общество с ограниченной ответственностью «Ромашка-Юг»',
            '6100000001',
            'Фактический адрес: 344000',
            'Консультант, Кодекс',
            'Абонентский договор',
            '15 от 02.11.2026',
            'с 1 ноября 2026 г. по 31 октября 2027 г.',
            'Период в подарок с 1 ноября 2027 г.',
            'Гарант-Главный Бухгалтер',
            'Проксима 5 ОД',
            '36511.00',
            '56486.66',
            'Правовой консалтинг. Премиум',
            'Законодательство России',
            'Платный Пакет Legal Tech Расширенный',
            'Контактное лицо по Гаранту: Орлова Анна Игоревна',
            'Email для интернет версии: buh@example.test',
            'Тестов Пётр Сергеевич',
            'Главный бухгалтер',
            'Клиент просит установить справочник',
        ]) {
            expect(text).toContain(expected);
        }
    });

    it('строка на каждый товар и на каждый контакт', async () => {
        const text = await render('common', WITH_RQ);

        expect(text).toContain('Система торговых аналитических решений');
        expect(text).toContain('Орлова Анна Игоревна');
        expect(text).toContain('Тестов Пётр Сергеевич');
    });

    it('несколько вариантов: шаблон прежний, товары и наполнение подписаны', async () => {
        const text = await render(
            'common',
            WITHOUT_RQ,
            createSupplyReportTemplateDataFixture({
                variants: [TWO_COMPLECTS, LICENCE_VARIANT],
            }),
        );

        expect(text).not.toMatch(/\$\{|\{[#/^]?[A-Za-z_]+\}/);
        expect(text).not.toContain('undefined');
        for (const expected of [
            'Договор услуг, 12 месяцев, 21200.00 руб. в месяц, всего 254400.00 руб.',
            'Офис и юрист: 12; Лицензия: 6',
            'Офис и юрист: Договор услуг; Лицензия: Абонентский договор',
            'Офис и юрист. ГАРАНТ-Профессионал. Юрист, Интернет 5 ОД:',
            'Судебная практика',
            '291600.00',
        ]) {
            expect(text).toContain(expected);
        }
    });

    it('блок реквизитов: есть у april-garant, у других порталов исчезает целиком', async () => {
        const withRq = await render('common', WITH_RQ);
        const withoutRq = await render('common', WITHOUT_RQ);

        expect(withRq).toContain('Реквизиты');
        expect(withRq).toContain('Тест-Банк');
        expect(withoutRq).not.toContain('Реквизиты');
        expect(withoutRq).not.toContain('Тест-Банк');
    });

    it('пустые необязательные строки исчезают вместе с подписью', async () => {
        const data = createSupplyReportTemplateDataFixture();
        const sparse = {
            ...data,
            client_company_primary_address: '',
            garant_client_assigned_name: undefined,
            garant_client_assigned_phone: undefined,
            email_garant: undefined,
            present_period: '',
            totalData: { ...data.totalData, total_product_name: '' },
            productRows: data.productRows.map(row => ({
                ...row,
                complect_sup: '',
            })),
            contacts: data.contacts.map(contact => ({
                ...contact,
                contact_post: '',
            })),
        };

        const text = await render('common', WITHOUT_RQ, sparse);

        expect(text).not.toContain('Фактический адрес');
        expect(text).not.toContain('Контактное лицо по Гаранту');
        expect(text).not.toContain('Email для интернет');
        expect(text).not.toContain('Период в подарок');
        expect(text).not.toContain('Проксима 5 ОД');
        expect(text).not.toContain('Главный бухгалтер');
        expect(text).not.toContain('${');
    });

    it('перевод строки в конце значения не даёт пустой строки', async () => {
        const text = await render('common', WITH_RQ);

        // «Менеджер» — значение сделки, которое приходит с \n на конце
        expect(text).toMatch(/Менеджер\s*Соколов Дмитрий\n/);
        expect(text).not.toMatch(/Соколов Дмитрий\n\n/);
    });

    it('портальный шаблон: те же поля без семи общих', async () => {
        const text = await render('april-garant', WITH_RQ);

        expect(text).not.toContain('undefined');
        expect(text).not.toMatch(/\$\{|\{[#/^]?[A-Za-z_]+\}/);
        expect(text).toContain('Соколов Дмитрий');
        expect(text).toContain('Гарант-Главный Бухгалтер');
        expect(text).not.toContain('Автор заявки');
        expect(text).not.toContain('Источник');
        expect(text).not.toContain('Громова Елена');
        expect(text).not.toContain('Входящий звонок');
    });
});
