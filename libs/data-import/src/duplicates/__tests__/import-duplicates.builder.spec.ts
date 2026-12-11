import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';
import {
    BulkDuplicateMatch,
    BulkDuplicateResult,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { ImportCompanyDraft } from '../../group/import-draft.types';
import {
    buildDuplicateQueries,
    buildImportDuplicatesReport,
} from '../import-duplicates.builder';

const company = (
    groupKey: string,
    patch: Partial<ImportCompanyDraft> = {},
): ImportCompanyDraft => ({
    groupKey,
    rowNumbers: [2],
    title: groupKey,
    inn: null,
    requisiteType: null,
    canCreateRequisite: false,
    ipPerson: null,
    region: null,
    legalAddress: null,
    source: null,
    segment: null,
    listName: null,
    amount: null,
    currency: 'RUB',
    competitors: [],
    comment: null,
    phones: [],
    emails: [],
    contacts: [],
    ...patch,
});

const match = (patch: Partial<BulkDuplicateMatch>): BulkDuplicateMatch => ({
    entityType: DuplicateEntityType.COMPANY,
    id: 1,
    title: 'Портал',
    assignedById: 1,
    via: 'inn',
    value: '7707083893',
    source: 'RQ_INN',
    ...patch,
});

describe('buildDuplicateQueries', () => {
    it('ИНН, название и телефоны/почты компании вместе с контактами без повторов', () => {
        const [query] = buildDuplicateQueries([
            company('inn:7707083893', {
                title: 'Сбер',
                inn: '7707083893',
                phones: [{ value: '+79281112233', key: '9281112233' }],
                emails: ['Info@Sber.ru'],
                contacts: [
                    {
                        rowNumbers: [2],
                        lastName: 'Петрова',
                        name: 'Анна',
                        secondName: null,
                        position: null,
                        phones: [
                            { value: '+79281112233', key: '9281112233' },
                            { value: '+79001112233', key: '9001112233' },
                        ],
                        emails: ['info@sber.ru', 'anna@sber.ru'],
                    },
                ],
            }),
        ]);
        expect(query).toEqual({
            key: 'inn:7707083893',
            inns: ['7707083893'],
            phones: ['79281112233', '79001112233'],
            emails: ['info@sber.ru', 'anna@sber.ru'],
            titles: ['Сбер'],
        });
    });

    it('без ИНН — пустой список ИНН', () => {
        expect(buildDuplicateQueries([company('title:а')])[0].inns).toEqual([]);
    });
});

describe('buildImportDuplicatesReport', () => {
    const result = (
        results: BulkDuplicateResult['results'],
    ): BulkDuplicateResult => ({
        results,
        stats: { commands: 10, requests: 1, durationMs: 5 },
        warnings: ['w'],
    });

    it('считает новые, с совпадениями, разбивку по признакам и наши прошлые загрузки', () => {
        const report = buildImportDuplicatesReport(
            [company('a'), company('b'), company('c')],
            result([
                {
                    key: 'a',
                    matches: [
                        match({ via: 'inn' }),
                        match({ via: 'phone', id: 2 }),
                        match({ via: 'phone', id: 3, createdByImport: 'imp1' }),
                    ],
                },
                { key: 'b', matches: [] },
                {
                    key: 'c',
                    matches: [
                        match({
                            entityType: DuplicateEntityType.CONTACT,
                            via: 'email',
                            companies: [
                                {
                                    entityType: DuplicateEntityType.COMPANY,
                                    id: 9,
                                    title: 'Наша',
                                    assignedById: 1,
                                    createdByImport: 'imp1',
                                },
                            ],
                        }),
                    ],
                },
            ]),
        );

        expect(report.summary).toMatchObject({
            companies: 3,
            newCompanies: 1,
            withMatches: 2,
            byVia: { inn: 1, phone: 1, email: 1, title: 0 },
            matches: 4,
            fromImports: {
                companies: 2,
                matches: 2,
                imports: [{ importId: 'imp1', matches: 2 }],
            },
            commands: 10,
            requests: 1,
            warnings: ['w'],
        });
        expect(report.companies.map(c => c.groupKey)).toEqual(['a', 'c']);
    });

    it('компания без результата проверки считается новой', () => {
        const report = buildImportDuplicatesReport([company('a')], result([]));
        expect(report.summary.newCompanies).toBe(1);
        expect(report.companies).toEqual([]);
    });
});
