import { ImportPreviewColumn } from '../../preview/import-preview.types';
import { ImportFieldTarget } from '../../write/import-field-target.const';
import { LiveCompanyFields } from '../company-live-field';
import { buildImportColumnReport } from '../import-column-report';
import {
    buildImportFieldReport,
    ImportFieldReportRow,
} from '../import-field-report';
import { importTargetOwnField } from '../import-own-field';

/** UF-имя нашего поля цели (как его ставит установщик). */
const ownName = (target: ImportFieldTarget): string => {
    const own = importTargetOwnField(target);
    if (!own) throw new Error(`У цели ${target} нет своего поля`);
    return own.fieldName;
};

const ownCode = (target: ImportFieldTarget): string =>
    importTargetOwnField(target)?.code ?? '';

/** Поля портала: наши «Регион» и ИНН стоят, «Конкуренты» — сопоставлены. */
const live: LiveCompanyFields = {
    [ownName('region')]: { type: 'string', formLabel: 'Регион' },
    [ownName('inn')]: { type: 'string', formLabel: 'ИНН' },
    UF_CRM_CLIENT_CONC: {
        type: 'enumeration',
        isMultiple: true,
        formLabel: 'Конкуренты клиента',
    },
    UF_CRM_CLIENT_LIST: { type: 'string', formLabel: 'Список (строкой)' },
};

const fields = (): ImportFieldReportRow[] =>
    buildImportFieldReport({
        override: {
            competitors: 'UF_CRM_CLIENT_CONC',
            // Сопоставлено со строкой, а нужен список — другой тип.
            listNameList: 'UF_CRM_CLIENT_LIST',
        },
        live: { company: live, contact: {} },
        modelFieldName: (_entity, code) =>
            code === ownCode('region')
                ? ownName('region')
                : code === ownCode('inn')
                  ? ownName('inn')
                  : null,
    });

const column = (
    key: ImportPreviewColumn['key'],
    header: string,
    filledRows?: number,
): ImportPreviewColumn => ({ key, header, title: header, filledRows });

describe('buildImportColumnReport', () => {
    it('наше поле стоит — запишем в него, с UF-именем для ссылки', () => {
        const [row] = buildImportColumnReport({
            columns: {
                recognized: [column('region', 'Область', 3)],
                unrecognized: [],
                warnings: [],
            },
            fields: fields(),
        });

        expect(row).toEqual({
            header: 'Область',
            key: 'region',
            title: 'Область',
            filledRows: 3,
            outcome: 'write',
            destinations: [
                {
                    entity: 'company',
                    fieldTitle: importTargetOwnField('region')?.name,
                    fieldName: ownName('region'),
                    outcome: 'write',
                    problem: null,
                },
            ],
        });
    });

    it('конкурент: бренд — в сопоставленное поле, комплект и текст — пропустим (полей нет)', () => {
        const [row] = buildImportColumnReport({
            columns: {
                recognized: [column('competitor', 'Конкурент', 5)],
                unrecognized: [],
                warnings: [],
            },
            fields: fields(),
        });

        expect(row.outcome).toBe('write');
        expect(
            row.destinations.map(d => [d.fieldName, d.outcome, d.problem]),
        ).toEqual([
            ['UF_CRM_CLIENT_CONC', 'write', null],
            [null, 'no_field', 'missing'],
            [null, 'no_field', 'missing'],
            // Поля контакта не стоят — те же три значения у людей пропустим.
            [null, 'no_field', 'missing'],
            [null, 'no_field', 'missing'],
            [null, 'no_field', 'missing'],
        ]);
        expect(row.destinations.map(d => d.entity)).toEqual([
            'company',
            'company',
            'company',
            'contact',
            'contact',
            'contact',
        ]);
        expect(row.destinations[0].fieldTitle).toBe('Конкуренты клиента');
    });

    it('сумма: в компанию и в контакт, у каждого своё поле', () => {
        const name = ownName('contactAmount');
        const [row] = buildImportColumnReport({
            columns: {
                recognized: [column('amount', 'Сумма', 2)],
                unrecognized: [],
                warnings: [],
            },
            fields: buildImportFieldReport({
                override: {},
                live: { company: {}, contact: { [name]: { type: 'money' } } },
                modelFieldName: entity => (entity === 'contact' ? name : null),
            }),
        });

        expect(
            row.destinations.map(d => [d.entity, d.outcome, d.fieldName]),
        ).toEqual([
            ['company', 'no_field', null],
            ['contact', 'write', name],
        ]);
    });

    it('сопоставлено с полем другого типа — пропустим с причиной; цель без поля и сопоставления не показываем', () => {
        const [withMapping] = buildImportColumnReport({
            columns: {
                recognized: [column('listName', 'Список', 2)],
                unrecognized: [],
                warnings: [],
            },
            fields: fields(),
        });
        expect(withMapping.destinations[1]).toMatchObject({
            fieldTitle: 'Список (строкой)',
            outcome: 'no_field',
            problem: 'wrong_type',
        });

        const [noMapping] = buildImportColumnReport({
            columns: {
                recognized: [column('listName', 'Список', 2)],
                unrecognized: [],
                warnings: [],
            },
            fields: buildImportFieldReport({
                override: {},
                live: { company: live, contact: {} },
                modelFieldName: () => null,
            }),
        });
        // «Название списка» в список — только по сопоставлению: нет его — нет и строки.
        expect(noMapping.destinations).toHaveLength(1);
        expect(noMapping.outcome).toBe('no_field');
    });

    it('ИНН: поле портала есть, реквизит — стандартный, «ИНН все связанные» не стоит', () => {
        const [row] = buildImportColumnReport({
            columns: {
                recognized: [column('inn', 'ИНН', 4)],
                unrecognized: [],
                warnings: [],
            },
            fields: fields(),
        });

        expect(
            row.destinations.map(d => [d.entity, d.outcome, d.fieldTitle]),
        ).toEqual([
            ['company', 'write', importTargetOwnField('inn')?.name],
            ['company', 'no_field', importTargetOwnField('innPool')?.name],
            ['requisite', 'write', 'ИНН'],
        ]);
    });

    it('пустая во всех строках колонка — «пустая», нераспознанная — без назначений', () => {
        const rows = buildImportColumnReport({
            columns: {
                recognized: [column('companyPhone', 'Телефон компании', 0)],
                unrecognized: ['Стадия'],
                warnings: [],
            },
            fields: fields(),
        });

        expect(rows.map(row => [row.header, row.outcome])).toEqual([
            ['Телефон компании', 'empty'],
            ['Стадия', 'unrecognized'],
        ]);
        expect(rows[0].destinations).toEqual([
            {
                entity: 'company',
                fieldTitle: 'Телефон',
                fieldName: null,
                outcome: 'write',
                problem: null,
            },
        ]);
        expect(rows[1]).toMatchObject({
            key: null,
            title: null,
            filledRows: null,
            destinations: [],
        });
    });

    it('портал не ответил: поля компании — «не проверены», стандартные — запишем', () => {
        const rows = buildImportColumnReport({
            columns: {
                recognized: [
                    column('region', 'Регион', 1),
                    column('title', 'Название', 1),
                    column('listName', 'Список', 1),
                ],
                unrecognized: [],
                warnings: [],
            },
            fields: null,
        });

        expect(rows.map(row => row.outcome)).toEqual([
            'unchecked',
            'write',
            'unchecked',
        ]);
        expect(rows[0].destinations[0]).toMatchObject({
            outcome: 'unchecked',
            fieldName: null,
        });
        expect(rows[2].destinations).toHaveLength(1);
    });

    it('предпросмотр до подсчёта заполненности — filledRows null, итог по полям', () => {
        const [row] = buildImportColumnReport({
            columns: {
                recognized: [column('title', 'Название')],
                unrecognized: [],
                warnings: [],
            },
            fields: fields(),
        });

        expect(row.filledRows).toBeNull();
        expect(row.outcome).toBe('write');
    });
});
