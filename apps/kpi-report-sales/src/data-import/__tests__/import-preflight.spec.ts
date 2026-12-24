import { ImportCompanyDraft, ImportWriteFieldMap } from '@lib/data-import';
import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { ImportListVariantWriter } from '../write/import-list-variant.writer';
import { runImportPreflight } from '../write/import-preflight';
import { FakeBitrix } from './fixtures/fake-bitrix';

const company = (patch: Partial<ImportCompanyDraft>): ImportCompanyDraft => ({
    groupKey: 'g',
    rowNumbers: [2],
    title: 'Т',
    inn: '7707083893',
    requisiteType: 'ORGANIZATION',
    canCreateRequisite: true,
    ipPerson: null,
    region: 'Воронеж',
    legalAddress: null,
    source: null,
    segment: 'B2B',
    listName: 'SalesMax',
    amount: 100,
    currency: 'RUB',
    competitors: [
        { raw: 'К+', brand: 'kons_plus', kit: null, recognized: true },
    ],
    comment: null,
    phones: [],
    emails: [],
    contacts: [],
    ...patch,
});

const LIVE = {
    UF_CRM_REGION: { type: 'string', isMultiple: false },
    UF_CRM_SEGMENT: { type: 'enumeration', isMultiple: false },
    UF_CRM_SRC: {
        type: 'enumeration',
        isMultiple: false,
        items: [{ ID: '525', VALUE: 'SalesMax' }],
    },
    UF_CRM_OP_INN: { type: 'string', isMultiple: false },
    UF_CRM_CONC: {
        type: 'enumeration',
        isMultiple: true,
        items: [
            { ID: '7', VALUE: 'Консультант+' },
            { ID: '8', VALUE: 'Другое' },
        ],
    },
};

/** PortalModel: наши поля — ИНН и конкуренты (вариант «Другое» — из модели). */
const portal = {
    getCompanyFieldByCode: (code: string): IField | undefined =>
        code === 'op_inn'
            ? ({ bitrixId: 'OP_INN', items: [] } as unknown as IField)
            : code === 'concurents_multiple'
              ? ({
                    bitrixId: 'CONC',
                    items: [{ code: 'other', bitrixId: 80 }],
                } as unknown as IField)
              : undefined,
    getContactField: (code: string): IField | undefined =>
        code === 'concurents_multiple'
            ? ({ bitrixId: 'C_CONC', items: [] } as unknown as IField)
            : code === 'op_import_amount'
              ? ({ bitrixId: 'C_AMOUNT', items: [] } as unknown as IField)
              : undefined,
    getFieldBitrixId: (field: IField) => `UF_CRM_${field.bitrixId}`,
};

const CONTACT_LIVE = {
    UF_CRM_C_AMOUNT: { type: 'money', isMultiple: false },
    UF_CRM_C_CONC: {
        type: 'enumeration',
        isMultiple: true,
        items: [{ ID: '71', VALUE: 'Консультант+' }],
    },
};

const contacts: ImportCompanyDraft['contacts'] = [
    {
        rowNumbers: [2],
        lastName: 'Иванов',
        name: 'Иван',
        secondName: null,
        position: null,
        phones: [],
        emails: [],
        amount: 100,
        currency: 'RUB',
        competitors: [
            {
                raw: 'К+ Проф',
                brand: 'kons_plus',
                kit: 'Проф',
                recognized: true,
            },
        ],
    },
];

const bitrix = (contactLive: object = CONTACT_LIVE) =>
    new FakeBitrix(
        () => ({ result: true }),
        method =>
            method === 'crm.company.fields'
                ? { result: LIVE }
                : method === 'crm.contact.fields'
                  ? { result: contactLive }
                  : method === 'crm.requisite.preset.list'
                    ? {
                          result: [
                              {
                                  ID: '1',
                                  XML_ID: '#CRM_REQUISITE_PRESET_DEF_RU_COMPANY#',
                                  ACTIVE: 'Y',
                              },
                          ],
                      }
                    : { result: [] },
    );

describe('runImportPreflight', () => {
    it('карта: переопределение портала → наше поле; нет поля / не тот тип — колонка пропускается с предупреждением', async () => {
        const result = await runImportPreflight({
            bitrix: bitrix(),
            portal,
            override: {
                override: {
                    region: 'UF_CRM_REGION',
                    segment: 'UF_CRM_SEGMENT',
                    listNameList: 'UF_CRM_SRC',
                    competitors: 'UF_CRM_CONC',
                },
                warnings: [],
            },
            companies: [company({ requisiteType: 'IP' })],
            addListVariants: false,
        });
        expect(result.map.fields.region?.fieldName).toBe('UF_CRM_REGION');
        expect(result.map.fields.inn?.fieldName).toBe('UF_CRM_OP_INN');
        expect(result.map.fields.segment).toBeUndefined();
        expect(result.map.listNameItemIds).toEqual({ salesmax: 525 });
        // Вариант из PortalModel важнее; нет в модели — по названию с портала.
        expect(result.map.competitorItemIds).toMatchObject({
            kons_plus: 7,
            other: 80,
        });
        expect(result.presets).toEqual({ org: 1, ip: null });
        const text = result.warnings.join('\n');
        expect(text).toContain(
            '«Сегмент клиента»: поле UF_CRM_SEGMENT другого типа',
        );
        expect(text).toContain('«Сумма»: поле не установлено');
        expect(text).toContain('«ИП» нет на портале');
        expect(result.missingListValues).toEqual([]);
    });

    it('нового варианта списка нет: ручка только предупреждает, ничего не пишет', async () => {
        const fake = bitrix();
        const result = await runImportPreflight({
            bitrix: fake,
            portal,
            override: {
                override: { listNameList: 'UF_CRM_SRC' },
                warnings: [],
            },
            companies: [company({ listName: 'ExportBase 2026' })],
            addListVariants: false,
        });
        expect(result.missingListValues).toEqual(['ExportBase 2026']);
        expect(result.warnings.join()).toContain('будут добавлены');
        expect(fake.calls.map(c => c.method)).not.toContain(
            'crm.company.userfield.update',
        );
    });
});

describe('runImportPreflight: поля контакта', () => {
    const run = (fake: FakeBitrix, patch: Partial<ImportCompanyDraft>) =>
        runImportPreflight({
            bitrix: fake,
            portal,
            override: { override: {}, warnings: [] },
            companies: [company(patch)],
            addListVariants: false,
        });

    it('свои поля контакта и ID вариантов — по полю контакта; недостающие — одним замечанием', async () => {
        const result = await run(bitrix(), { contacts });

        expect(result.map.fields.contactAmount?.fieldName).toBe(
            'UF_CRM_C_AMOUNT',
        );
        expect(result.map.contactCompetitorItemIds).toEqual({ kons_plus: 71 });
        const lost = result.warnings.filter(w => w.startsWith('Контакты:'));
        expect(lost).toEqual([
            'Контакты: на портале нет полей — Комплект конкурента, Конкурент (исходный текст). У контактов эти данные не запишем, у компании — запишем.',
        ]);
    });

    it('поле другого типа — в то же замечание', async () => {
        const result = await run(
            bitrix({ UF_CRM_C_AMOUNT: { type: 'string' } }),
            { contacts },
        );

        const lost = result.warnings.filter(w => w.startsWith('Контакты:'));
        expect(lost).toHaveLength(1);
        expect(lost[0]).toContain(
            'Сумма, Конкуренты, Комплект конкурента, Конкурент (исходный текст)',
        );
    });

    it('у контактов нет данных — crm.contact.fields не читается', async () => {
        const fake = bitrix();
        const result = await run(fake, { contacts: [] });

        expect(fake.calls.map(c => c.method)).not.toContain(
            'crm.contact.fields',
        );
        expect(result.warnings.join()).not.toContain('Контакты:');
    });
});

describe('ImportListVariantWriter', () => {
    const map = (): ImportWriteFieldMap => ({
        fields: {
            listNameList: {
                target: 'listNameList',
                fieldName: 'UF_CRM_SRC',
                kind: 'enumeration',
            },
        },
        competitorItemIds: {},
        contactCompetitorItemIds: {},
        listNameItemIds: { salesmax: 525 },
    });

    it('добавляет только новые варианты и берёт их ID', async () => {
        let list = [{ ID: '525', VALUE: 'SalesMax' }];
        const fake = new FakeBitrix(
            () => ({ result: true }),
            (method, params) => {
                if (method === 'crm.company.userfield.update') {
                    const fields = params.fields as {
                        LIST: { VALUE: string }[];
                    };
                    list = [
                        ...list,
                        ...fields.LIST.map((item, i) => ({
                            ID: String(900 + i),
                            VALUE: item.VALUE,
                        })),
                    ];
                    return { result: true };
                }
                return { result: [{ ID: '221', LIST: list }] };
            },
        );
        const target = map();
        const result = await new ImportListVariantWriter(fake).addMissing(
            target,
            ['ExportBase 2026'],
        );
        expect(result).toEqual({ added: ['ExportBase 2026'], warnings: [] });
        expect(target.listNameItemIds['exportbase 2026']).toBe(900);
        const update = fake.calls.find(
            c => c.method === 'crm.company.userfield.update',
        );
        expect(update?.params).toEqual({
            id: 221,
            fields: { LIST: [{ VALUE: 'ExportBase 2026' }] },
        });
    });

    it('добавить нельзя (отказ портала) — предупреждение, значение пойдёт строкой', async () => {
        const fake = new FakeBitrix(
            () => ({ result: true }),
            method => {
                if (method === 'crm.company.userfield.update')
                    throw new Error('Access denied');
                return { result: [{ ID: '221', LIST: [] }] };
            },
        );
        const target = map();
        const result = await new ImportListVariantWriter(fake).addMissing(
            target,
            ['ExportBase 2026'],
        );
        expect(result.added).toEqual([]);
        expect(result.warnings[0]).toContain('записаны только строкой');
        expect(target.listNameItemIds['exportbase 2026']).toBeUndefined();
    });
});
