import { CONTRACT_LTYPE } from '../../../document-generate/type/contract.type';
import { DocumentSupplyReportGenerateDto } from '../../dto/document-supply-report-generate.dto';
import {
    SupplyReportDataService,
    SupplyReportTemplateData,
} from '../../services/data/supply-report-data.service';

/**
 * Правдоподобный запрос на отчёт о поставке с вымышленным клиентом.
 *
 * Данные проходят через настоящий `SupplyReportDataService`, поэтому в
 * фикстуре те же особенности, что у боевых данных: подписи внутри значений
 * («Контактное лицо по Гаранту: …»), переводы строк в конце значений,
 * запятая в конце адреса, спецификация с платным пакетом Legal Tech.
 * Ни одного значения реального клиента здесь нет.
 */

const SUPPLY = ['internet', 'proxima'];
const CONTRACT = ['abon'];

const specItem = (code: string, value: string) => ({
    code,
    value,
    type: 'string',
    contractType: CONTRACT,
    supplies: SUPPLY,
});

const yesNo = (code: string, yes: boolean) => ({
    type: 'select',
    code,
    value: { code: yes ? 'yes' : 'no' },
    items: [
        { code: 'yes', name: 'Да' },
        { code: 'no', name: 'Нет' },
    ],
});

const arow = (
    name: string,
    price: number,
    supply: string | null,
): Record<string, unknown> => ({
    name,
    productType: 'garant',
    currentSupply: supply ? { name: supply } : undefined,
    supply: supply ? { name: supply } : undefined,
    price: {
        current: price,
        sum: price,
        default: price,
        quantity: 1,
        measure: { name: 'мес.' },
    },
    product: { contractCoefficient: 1, contractSupplyProp1: 'Сетевой ключ' },
});

/** Запрос на отчёт. `over` подменяет верхнеуровневые поля. */
export const createSupplyReportDtoFixture = (
    over: Record<string, unknown> = {},
): DocumentSupplyReportGenerateDto =>
    ({
        domain: 'april-garant.bitrix24.ru',
        companyId: '10500',
        dealId: '20700',
        userId: 7,
        providerId: 3,
        contractType: CONTRACT_LTYPE.ABON,
        contract: {
            aprilName: 'Абонентский договор',
            prepayment: 1,
            contract: {
                coefficient: 1,
                productName:
                    'Услуги по сопровождению Электронного периодического справочника «Система ГАРАНТ»',
            },
        },
        productSet: {},
        arows: [
            arow('Гарант-Главный Бухгалтер', 36511, 'Проксима 5 ОД'),
            arow('Правовой консалтинг. Премиум', 15375.66, null),
            arow('Система торговых аналитических решений', 4600, null),
        ],
        total: {
            name: 'Гарант-Главный Бухгалтер + Правовой консалтинг. Премиум + Система торговых аналитических решений',
            supply: { name: 'Проксима 5 ОД' },
            price: {
                current: 56486.66,
                sum: 56486.66,
                quantity: 1,
                measure: { name: 'мес.' },
            },
            product: { contractCoefficient: 1 },
        },
        supply: { type: 'internet' },
        region: { title: 'Ростовская область' },
        bxrq: {
            fields: [
                { code: 'inn', value: '6100000001' },
                {
                    code: 'fullname',
                    value: 'Общество с ограниченной ответственностью «Ромашка-Юг»',
                },
                { code: 'shortname', value: 'ООО «Ромашка-Юг»' },
                { code: 'phone', value: '+7 863 000-00-00' },
            ],
            address: {
                items: [
                    {
                        type_id: 6,
                        fields: [
                            { code: 'address_country', value: 'Россия' },
                            {
                                code: 'address_region',
                                value: 'Ростовская область',
                            },
                            { code: 'address_city', value: 'Ростов-на-Дону' },
                            {
                                code: 'address_1',
                                value: 'ул. Тестовая, 1, офис 12',
                            },
                        ],
                    },
                    {
                        type_id: 1,
                        fields: [
                            { code: 'address_postal_code', value: '344000' },
                            { code: 'address_city', value: 'Ростов-на-Дону' },
                            { code: 'address_1', value: 'пр. Образцовый, 5' },
                        ],
                    },
                ],
            },
            bank: {
                items: [
                    {
                        fields: [
                            { code: 'bank_name', value: 'Тест-Банк' },
                            { code: 'bank_pc', value: '40702810000000000001' },
                            { code: 'bank_kc', value: '30101810000000000002' },
                            { code: 'bank_bik', value: '040000001' },
                        ],
                    },
                ],
            },
        },
        contractProviderState: {
            current: { rq: { fullname: 'ООО «Апрель-Тест»' } },
        },
        contractSpecificationState: {
            items: [
                specItem(
                    'specification_iblocks',
                    'Законодательство России\nПрактика высших судебных органов\nОнлайн-архив практики мировых судей',
                ),
                specItem(
                    'specification_ifree',
                    'Архивы ГАРАНТа\nБольшая домашняя правовая энциклопедия',
                ),
                specItem('specification_lt_free', 'Гарант-LegalTech. Малый'),
                specItem(
                    'specification_lt_free_services',
                    'Интернет-семинары\nКонструктор правовых документов',
                ),
                specItem('specification_lt_packet', 'Расширенный'),
                specItem(
                    'specification_lt_services',
                    'Проверка контрагентов\nШаблоны договоров',
                ),
                specItem('specification_pk', 'Правовой консалтинг. Премиум'),
            ],
        },
        bxCompanyItems: {
            op_concurents: { current: 'Консультант, Кодекс' },
            op_category: { current: { name: 'Средний' } },
            op_client_type: { current: { name: 'Коммерческие' } },
            supply_information: {
                current:
                    'Работают с бухгалтерской программой, нужен доступ для двух рабочих мест',
            },
        },
        bxDealItems: {
            contract_start: { current: '2026-11-01' },
            contract_end: { current: '2027-10-31' },
            contract_present_start: { current: '2027-11-01' },
            contract_present_end: { current: '2027-12-31' },
            garant_client_assigned_name: { current: 'Орлова Анна Игоревна' },
            garant_client_assigned_phone: { current: '+7 900 000-00-01' },
            garant_client_email: { current: 'buh@example.test' },
            supply_date: { current: '2026-11-05' },
            first_pay_date: { current: '2026-11-03' },
            manager_op: { current: 'Соколов Дмитрий' },
            manager_tmc: { current: 'Громова Елена' },
            op_source_select: { current: { name: 'Входящий звонок' } },
        },
        bxContacts: [
            {
                contact: {
                    NAME: 'Орлова Анна Игоревна',
                    POST: 'Главный бухгалтер',
                    COMMENTS: 'Основной контакт для поставки',
                    PHONE: [
                        { VALUE: '+7 900 000-00-01' },
                        { VALUE: '+7 863 000-00-02' },
                    ],
                },
                fields: [
                    {
                        field: {
                            code: 'ork_is_most_user',
                            title: 'Основной пользователь',
                        },
                        current: { code: 'yes', title: 'Да' },
                    },
                    {
                        field: {
                            code: 'contact_client_status',
                            title: 'Лояльность',
                        },
                        current: { code: '5', title: '5' },
                    },
                    {
                        field: {
                            code: 'ork_call_frequency',
                            title: 'Частота звонков',
                        },
                        current: { code: 'month', title: 'Раз в месяц' },
                    },
                ],
            },
            {
                contact: {
                    NAME: 'Тестов Пётр Сергеевич',
                    POST: 'Директор',
                    PHONE: [{ VALUE: '+7 900 000-00-03' }],
                },
                fields: [
                    {
                        field: {
                            code: 'contact_client_status',
                            title: 'Лояльность',
                        },
                        current: { code: '3', title: '3' },
                    },
                ],
            },
        ],
        supplyReport: [
            { type: 'date', code: 'sale_date', value: '2026-11-02' },
            {
                type: 'date',
                code: 'client_call_date',
                value: '2026-11-04 10:30',
            },
            yesNo('is_contract_done', true),
            {
                type: 'string',
                code: 'contract_number',
                value: '15 от 02.11.2026',
            },
            {
                type: 'select',
                code: 'contract_result',
                value: { code: 'in_progress' },
                items: [{ code: 'in_progress', name: 'На подписи у клиента' }],
            },
            yesNo('is_invoice_done', true),
            {
                type: 'string',
                code: 'invoice_number',
                value: '48 от 02.11.2026',
            },
            {
                type: 'select',
                code: 'invoice_result',
                value: { code: 'in_progress' },
                items: [{ code: 'in_progress', name: 'На оплате' }],
            },
            {
                type: 'text',
                code: 'situation_comments',
                value: 'Клиент просит установить справочник до начала отчётного периода.\nСчёт отправлен на почту бухгалтера.',
            },
        ],
        clientType: { id: 0, code: 'org', name: 'Организация' },
        consalting: { current: { title: 'Горячая Линия' } },
        ...over,
    }) as unknown as DocumentSupplyReportGenerateDto;

/** Данные шаблона отчёта — результат настоящей сборки на фикстуре запроса. */
export const createSupplyReportTemplateDataFixture = (
    over: Record<string, unknown> = {},
): SupplyReportTemplateData =>
    new SupplyReportDataService().prepareTemplateData(
        createSupplyReportDtoFixture(over),
    );
