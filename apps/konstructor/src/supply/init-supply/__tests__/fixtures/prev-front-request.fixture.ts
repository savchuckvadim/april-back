/**
 * Тело заявки, каким его собирает фронт, выложенный до 31.12.2026: два варианта
 * вместе, у первого два комплекта. Форма снята с запроса той сборки, состав
 * сокращён, клиент выдуман. Чего в нём нет: `compositionMode`, у комплектов
 * `rowIndex` и своего `lt` (Legal Tech один на вариант).
 *
 * Новые поля сюда не добавляют: бэк выкладывается раньше фронта, а открытые
 * вкладки менеджеров ещё долго шлют заявку в этом виде.
 */
const CREATED_AT = '2026-12-31T12:00:00.000Z';

const SUPPLY = {
    code: 'internet_5',
    usersQuantity: 5,
    number: 4,
    name: 'Интернет 5 ОД',
    type: 'internet',
    coefficient: 3,
    quantityForKp: 'Интернет версия на 5 одновременных доступов к системе',
    contractPropSuppliesQuantity: '5',
};

const CONTRACT = {
    id: 0,
    contract: {
        id: 0,
        name: 'Абонентский год',
        shortName: 'abonYear',
        fullName: 'Абонентский год',
        created_at: CREATED_AT,
        updated_at: null,
        productName: 'Абонентский год',
    },
    code: 'abonYear',
    shortName: 'abonYear',
    number: 3,
    aprilName: 'Абонентский год',
    bitrixName: 'Абонентский год',
    discount: 0.8,
    itemId: 3616,
    prepayment: 12,
    order: 3,
    portalMeasure: {
        id: 14,
        measure_id: 14,
        portal_id: 0,
        bitrixId: '25',
        name: 'абон. 12 мес.',
        shortName: 'абон. 12 мес.',
        fullName: 'Абонемент 12 месяцев',
        created_at: CREATED_AT,
        updated_at: CREATED_AT,
        measure: {},
    },
    measureCode: 25,
    measureFullName: 'Абонемент 12 месяцев',
    measureId: 14,
    measureName: 'абон. 12 мес.',
    measureNumber: 14,
};

const REGION = {
    number: 0,
    abs: 3975.6,
    name: 'stv',
    title: 'Ставропольский край',
    infoblock: 'Законодательство Ставропольского края',
};

const rowOf = (name: string, productType: string, sum: number) => ({
    number: 0,
    name,
    shortName: name,
    type: 'general',
    id: 0,
    setId: 0,
    isUpdating: false,
    productType,
    complect: { type: 'prof', number: 0 },
    contract: { name: CONTRACT.aprilName, number: CONTRACT.number },
    supply: {
        name: SUPPLY.name,
        forkp: SUPPLY.quantityForKp,
        number: SUPPLY.number,
        type: SUPPLY.type,
    },
    price: {
        default: sum,
        current: sum,
        measure: {
            id: 14,
            code: 25,
            type: 12,
            name: 'абон. 12 мес.',
            contractNumber: 3,
        },
        month: sum / 12,
        quantity: 1,
        discount: { precent: 1, amount: 0, current: 'percent' },
        sum,
    },
    product: {
        number: 0,
        name,
        productId: 3616,
        complectNumber: 0,
        complectName: name,
        withConsalting: false,
        complectType: 'prof',
        abs: false,
        supplyNumber: SUPPLY.number,
        supplyName: SUPPLY.name,
        supplyType: SUPPLY.type,
        quantityForKp: SUPPLY.quantityForKp,
        contractCoefficient: 12,
        contract: CONTRACT,
        supply: SUPPLY,
        type: productType,
    },
    currentSupply: SUPPLY,
});

type Row = ReturnType<typeof rowOf>;

const totalOf = (rows: Row[]): Row => ({
    ...rowOf(
        rows.map(({ name }) => name).join(' + '),
        'garant',
        rows.reduce((sum, { price }) => sum + price.sum, 0),
    ),
});

const setsOf = (rows: Row[]) => ({
    general: [
        {
            id: 0,
            show: false,
            rows: {
                garant: rows.filter(row => row.productType === 'garant'),
                lt: rows.filter(row => row.productType === 'lt'),
                consalting: [],
                star: [],
            },
            total: [totalOf(rows)],
        },
    ],
    alternative: [],
});

const groupOf = (type: string, groupsName: string, names: string[]) => ({
    groupsName,
    type,
    value: names.map(name => ({
        name,
        title: name,
        number: 0,
        code: name,
        checked: true,
        weight: 0.5,
        description: null,
        isLa: false,
        isRegion: false,
        subtitle: null,
    })),
});

const variantOf = (
    variantSmartId: number,
    title: string,
    rows: Row[],
    over: Record<string, unknown>,
) => ({
    variantSmartId,
    title,
    contractType: 'abon',
    supply: SUPPLY,
    contract: CONTRACT,
    rows,
    sets: setsOf(rows),
    total: totalOf(rows),
    ...over,
});

const NPA = 'Нормативно-правовые акты';
const CONSULTING = 'Правовой консалтинг';

const LT_FREE = {
    freePacket: 'ГАРАНТ-LegalTech. Малый пакет',
    freeServices: ['Конструктор правовых документов'],
    paidPacket: '',
    paidServices: [],
    paidPackets: [],
};

/** Поле сделки, каким его отдаёт форма отчёта: описание с портала и значение. */
const dealField = (code: string, current: string | null) => ({
    field: {
        items: [],
        id: 1,
        name: code,
        title: code,
        code,
        type: 'string',
        bitrixId: code.toUpperCase(),
        bitrixCamelId: code,
        entity_id: 1,
        parent_type: 'deal',
    },
    bitrixId: code.toUpperCase(),
    current,
    isRequired: true,
    items: [],
});

/** Новое тело на каждый вызов: тест правит своё. */
export const prevFrontRequest = (): Record<string, unknown> => {
    const holding = [
        rowOf('Гарант-Бухгалтер', 'garant', 190185.6),
        rowOf('Гарант-Юрист', 'garant', 238915.2),
        rowOf('ГАРАНТ-LegalTech. Малый пакет', 'lt', 17280),
    ];
    const branch = [rowOf('Гарант-Мастер', 'garant', 120000)];
    const accountant = [
        groupOf('npa', NPA, ['Законодательство России']),
        groupOf('lt', 'Legal Tech', ['Гарант ЧекДок']),
    ];
    const lawyer = [
        groupOf('npa', NPA, ['Законодательство Ставропольского края']),
        groupOf('consulting', CONSULTING, ['Горячая Линия']),
    ];
    const body = {
        domain: 'gsr.bitrix24.ru',
        rpa_id: null,
        providerId: 1,
        userId: null,
        companyId: 1,
        companyName: 'ООО «Ромашка»',
        dealId: 226943,
        serviceSmartId: null,
        bxContacts: [],
        contract: CONTRACT,
        contractType: 'abon',
        regions: { inComplect: [REGION], favorite: [], noWidth: [] },
        region: REGION,
        bxrq: {
            preset_id: 0,
            fields: [],
            address: { items: [] },
            bank: { current: { id: 0, fields: [] }, items: [] },
        },
        clientType: { code: 'org', name: 'Организация' },
        contractSpecificationState: {
            items: [
                {
                    type: 'text',
                    name: 'Наименование',
                    value: 'Гарант-Бухгалтер \nГарант-Юрист \n',
                    isRequired: false,
                    code: 'complect_name',
                    group: 'specification',
                    isActive: true,
                    isDisable: false,
                    order: 0,
                    includes: ['org', 'org_state', 'ip', 'advokat', 'fiz'],
                    supplies: ['internet', 'proxima'],
                    contractType: ['service', 'lic', 'abon', 'key'],
                },
            ],
        },
        supplyReport: [],
        bxDealItems: { contract_start: dealField('contract_start', null) },
        bxCompanyItems: { op_client_type: dealField('op_client_type', '31') },
        file: 'https://file',
        complectArmIds: [],
        clientArmId: '',
        supply: SUPPLY,
        total: [totalOf(holding)],
        flow: 'supply',
        files: [],
        variants: [
            variantOf(9001, 'Головной офис', holding, {
                complect: [...accountant, ...lawyer],
                complects: [
                    {
                        title: 'Гарант-Бухгалтер',
                        supplyName: SUPPLY.name,
                        complect: accountant,
                    },
                    {
                        title: 'Гарант-Юрист',
                        supplyName: SUPPLY.name,
                        complect: lawyer,
                    },
                ],
                lt: {
                    ...LT_FREE,
                    paidPacket: 'ГАРАНТ-LegalTech. Малый пакет',
                    paidServices: ['Аналитическая система "Сутяжник"'],
                },
            }),
            variantOf(9002, 'Филиал', branch, {
                complect: accountant,
                lt: LT_FREE,
            }),
        ],
        salesFlow: true,
    };
    return JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
};
