import { buildCompanyCommands } from '../import-company-commands.builder';
import { ImportCompanyCommandsInput } from '../import-company-commands.builder';
import { company, contact, fullMap, plan } from './fixtures/write.fixtures';

const NOTHING = { companyId: null, requisiteId: null, contactIds: {} };

const input = (
    patch: Partial<ImportCompanyCommandsInput> = {},
): ImportCompanyCommandsInput => ({
    company: company('k0', {
        title: 'ООО «Ромашка» & Ко',
        rowNumbers: [5, 6],
        inn: '7707083893',
        requisiteType: 'ORGANIZATION',
        canCreateRequisite: true,
        legalAddress: 'г. Воронеж, ул. Мира, 1',
        region: 'Воронеж',
        amount: 1500,
        phones: [
            { value: '+74732000000', key: '4732000000' },
            { value: '+79001112233', key: '9001112233' },
        ],
        emails: ['info@example.com'],
        comment: 'строка 1\nстрока 2',
        contacts: [
            contact(5),
            contact(6, { lastName: 'Бухгалтер', name: '—' }),
        ],
    }),
    plan: plan(0),
    importId: 'imp1',
    map: fullMap(),
    presets: { org: 1, ip: 3 },
    existing: null,
    created: NOTHING,
    maxCommands: 50,
    ...patch,
});

type Fields = Record<string, unknown>;
const fieldsOf = (params: Record<string, unknown>): Fields =>
    params.fields as Fields;

describe('buildCompanyCommands: создание', () => {
    it('компания → реквизит → адрес → контакты одной группой, ссылки $result целым значением, метки загрузки', () => {
        const { commands, deferredContacts } = buildCompanyCommands(input());
        expect(commands.map(c => [c.cmd, c.method])).toEqual([
            ['c0', 'crm.company.add'],
            ['r0', 'crm.requisite.add'],
            ['a0', 'crm.address.add'],
            ['k0_5', 'crm.contact.add'],
            ['k0_6', 'crm.contact.add'],
        ]);
        expect(deferredContacts).toEqual([]);

        const companyFields = fieldsOf(commands[0].params);
        expect(companyFields).toMatchObject({
            ASSIGNED_BY_ID: 7,
            ORIGINATOR_ID: 'april-import',
            ORIGIN_ID: 'imp1:5',
            UF_REGION: 'Воронеж',
            UF_AMOUNT: '1500|RUB',
            UF_INN: '7707083893',
            UF_INN_POOL: ['7707083893'],
            // «+» в batch-строке стал бы пробелом — экранирован.
            PHONE: [
                { VALUE: '%2B74732000000', VALUE_TYPE: 'WORK' },
                { VALUE: '%2B79001112233', VALUE_TYPE: 'MOBILE' },
            ],
            EMAIL: [{ VALUE: 'info@example.com', VALUE_TYPE: 'WORK' }],
        });
        // «&» и переносы экранированы для batch-строки.
        expect(companyFields.TITLE).toBe('ООО «Ромашка» %26 Ко');
        expect(companyFields.COMMENTS).toBe('строка 1%0Aстрока 2');

        expect(fieldsOf(commands[1].params)).toMatchObject({
            ENTITY_TYPE_ID: 4,
            ENTITY_ID: '$result[c0]',
            PRESET_ID: 1,
            RQ_INN: '7707083893',
            XML_ID: 'imp1:5',
            ORIGINATOR_ID: 'april-import',
        });
        expect(fieldsOf(commands[2].params)).toMatchObject({
            TYPE_ID: 6,
            ENTITY_TYPE_ID: 8,
            ENTITY_ID: '$result[r0]',
        });
        expect(fieldsOf(commands[4].params)).toMatchObject({
            NAME: '—',
            LAST_NAME: 'Бухгалтер',
            POST: 'Бухгалтер',
            COMPANY_ID: '$result[c0]',
            ASSIGNED_BY_ID: 7,
            ORIGIN_ID: 'imp1:6',
        });
    });

    it('ИП: шаблон ИП и ФИО в реквизите', () => {
        const { commands } = buildCompanyCommands(
            input({
                company: company('k0', {
                    inn: '500100732259',
                    requisiteType: 'IP',
                    canCreateRequisite: true,
                    ipPerson: {
                        lastName: 'Петров',
                        name: 'Пётр',
                        secondName: 'Петрович',
                    },
                }),
            }),
        );
        expect(fieldsOf(commands[1].params)).toMatchObject({
            PRESET_ID: 3,
            RQ_LAST_NAME: 'Петров',
            RQ_FIRST_NAME: 'Пётр',
            RQ_SECOND_NAME: 'Петрович',
        });
    });

    it('нет шаблона реквизитов — реквизита нет, ИНН в поле, предупреждение', () => {
        const result = buildCompanyCommands(
            input({ presets: { org: null, ip: null } }),
        );
        expect(result.commands.some(c => c.role === 'requisite')).toBe(false);
        expect(fieldsOf(result.commands[0].params).UF_INN).toBe('7707083893');
        expect(result.warnings[0]).toContain('Организация');
    });

    it('не влезшие контакты откладываются; уже созданное (продолжение) не повторяется', () => {
        const small = buildCompanyCommands(input({ maxCommands: 4 }));
        expect(small.commands).toHaveLength(4);
        expect(small.deferredContacts.map(c => c.rowNumbers[0])).toEqual([6]);

        const resumed = buildCompanyCommands(
            input({
                created: {
                    companyId: 77,
                    requisiteId: 9,
                    contactIds: { 5: 100 },
                },
            }),
        );
        expect(resumed.commands.map(c => c.cmd)).toEqual(['k0_6']);
        expect(fieldsOf(resumed.commands[0].params).COMPANY_ID).toBe(77);
    });

    it('skip — ни одной команды', () => {
        const result = buildCompanyCommands(
            input({ plan: plan(0, { action: 'skip' }) }),
        );
        expect(result.commands).toEqual([]);
    });
});

describe('buildCompanyCommands: дописывание (merge)', () => {
    const existing = {
        id: 500,
        assignedById: 42,
        values: {
            UF_REGION: 'Москва',
            UF_AMOUNT: '|RUB',
            UF_INN: '',
            UF_INN_POOL: ['7700000000'],
            PHONE: [{ ID: '1', VALUE: '+7111', VALUE_TYPE: 'WORK' }],
            EMAIL: undefined,
            COMMENTS: '',
        },
    };

    it('только пустые поля, пул ИНН объединением, контакты — ответственному компании, реквизит не создаётся', () => {
        const { commands } = buildCompanyCommands(
            input({
                plan: plan(0, {
                    action: 'merge',
                    targetCompanyId: 500,
                    responsibleId: null,
                }),
                existing,
            }),
        );
        expect(commands.map(c => c.cmd)).toEqual(['u0', 'k0_5', 'k0_6']);
        const update = commands[0].params;
        expect(update.id).toBe(500);
        const fields = fieldsOf(update);
        expect(fields.UF_REGION).toBeUndefined();
        expect(fields.PHONE).toBeUndefined();
        expect(fields).toMatchObject({
            UF_AMOUNT: '1500|RUB',
            UF_INN: '7707083893',
            UF_INN_POOL: ['7700000000', '7707083893'],
            EMAIL: [{ VALUE: 'info@example.com', VALUE_TYPE: 'WORK' }],
        });
        expect(fieldsOf(commands[1].params)).toMatchObject({
            COMPANY_ID: 500,
            ASSIGNED_BY_ID: 42,
        });
    });

    const merge = (patch: Partial<ImportCompanyCommandsInput> = {}) =>
        buildCompanyCommands(
            input({
                plan: plan(0, { action: 'merge', targetCompanyId: 500 }),
                existing: {
                    id: 500,
                    assignedById: 42,
                    values: {
                        UF_AMOUNT: '999|RUB',
                        UF_CONC: ['5'],
                        COMMENTS: 'писал менеджер',
                    },
                },
                ...patch,
            }),
        );
    const competitors = [
        { raw: 'К+', brand: 'kons_plus' as const, kit: null, recognized: true },
    ];

    it('заполненная сумма перезаписывается итогом загрузки, конкуренты и комментарий — нет', () => {
        const { commands } = merge({
            company: company('k0', {
                amount: 1500,
                competitors,
                comment: 'из файла',
            }),
        });
        const fields = fieldsOf(commands[0].params);
        expect(fields.UF_AMOUNT).toBe('1500|RUB');
        expect(fields.UF_CONC).toBeUndefined();
        expect(fields.COMMENTS).toBeUndefined();
    });

    it('в файле суммы нет — прежняя не трогается', () => {
        const { commands } = merge({
            company: company('k0', { amount: null, region: 'Воронеж' }),
        });
        const fields = fieldsOf(commands[0].params);
        expect(fields.UF_REGION).toBe('Воронеж');
        expect(fields).not.toHaveProperty('UF_AMOUNT');
    });

    it('компания портала не прочитана — без команд, с замечанием', () => {
        const result = buildCompanyCommands(
            input({
                plan: plan(0, { action: 'merge', targetCompanyId: 500 }),
                existing: null,
            }),
        );
        expect(result.commands).toEqual([]);
        expect(result.warnings[0]).toContain('500');
    });
});

describe('buildCompanyCommands: поля контакта', () => {
    it('сумма и конкурент своей строки — в команде контакта, значения экранированы', () => {
        const { commands } = buildCompanyCommands(
            input({
                company: company('k0', {
                    contacts: [
                        contact(5, {
                            amount: 700,
                            competitors: [
                                {
                                    raw: 'К+ & Ко',
                                    brand: 'kons_plus',
                                    kit: null,
                                    recognized: true,
                                },
                            ],
                        }),
                    ],
                }),
            }),
        );
        const added = commands.find(c => c.role === 'contact');
        expect(fieldsOf(added?.params ?? {})).toMatchObject({
            UF_C_AMOUNT: '700|RUB',
            UF_C_CONC: [111],
            UF_C_RAW: 'К%2B %26 Ко',
        });
    });
});
