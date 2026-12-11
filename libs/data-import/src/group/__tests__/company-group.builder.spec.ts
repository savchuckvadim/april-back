import {
    IMPORT_COLUMN_KEYS,
    ImportColumnKey,
} from '../../columns/import-column.const';
import { normalizeImportRow } from '../../normalize/import-row.normalizer';
import { groupImportRows } from '../company-group.builder';
import { CONTACT_FALLBACK_NAME, CONTACT_NO_NAME } from '../contact-merge.util';
import { NormalizedImportRow } from '../import-draft.types';

let rowCounter = 1;
const row = (
    values: Partial<Record<ImportColumnKey, string>>,
): NormalizedImportRow => {
    rowCounter++;
    const all = Object.fromEntries(
        IMPORT_COLUMN_KEYS.map(key => [key, values[key] ?? '']),
    );
    return normalizeImportRow({
        rowNumber: rowCounter,
        values: all as Record<ImportColumnKey, string>,
    });
};

describe('groupImportRows', () => {
    beforeEach(() => {
        rowCounter = 1;
    });

    it('склейка по ИНН: название из первой строки, разные названия — предупреждение', () => {
        const result = groupImportRows([
            row({ title: 'СПССОК Восход ', inn: '6161000010' }),
            row({ title: 'Деулина Елена Ивановна', inn: '6161000010' }),
        ]);
        expect(result.companies).toHaveLength(1);
        expect(result.companies[0]).toMatchObject({
            groupKey: 'inn:6161000010',
            title: 'СПССОК Восход',
            rowNumbers: [2, 3],
        });
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0]).toMatchObject({
            rowNumber: 3,
            level: 'warning',
        });
        expect(result.issues[0].message).toContain(
            'Разные названия у одного ИНН 6161000010',
        );
    });

    it('без ИНН — по точному названию без учёта регистра и пробелов', () => {
        const result = groupImportRows([
            row({ title: 'ООО  Ромашка' }),
            row({ title: 'ооо ромашка ' }),
            row({ title: 'ООО Ромашка-2' }),
        ]);
        expect(result.companies.map(c => c.rowNumbers)).toEqual([[2, 3], [4]]);
    });

    it('строка без ИНН присоединяется к единственной компании с ИНН и тем же названием', () => {
        const result = groupImportRows([
            row({ title: 'Лютик', inn: '6161000027' }),
            row({ title: 'Лютик' }),
        ]);
        expect(result.companies).toHaveLength(1);
        expect(result.companies[0].inn).toBe('6161000027');
    });

    it('строки без названия не попадают в компании', () => {
        expect(groupImportRows([row({ inn: '6161000010' })]).companies).toEqual(
            [],
        );
    });

    it('поля компании: первое непустое, расхождение — предупреждение; реквизит только с адресом', () => {
        const result = groupImportRows([
            row({ title: 'А', inn: '6161000010', segment: 'Коммерция' }),
            row({
                title: 'А',
                inn: '6161000010',
                segment: 'Бюджет',
                legalAddress: 'г. Ростов',
            }),
        ]);
        const company = result.companies[0];
        expect(company).toMatchObject({
            segment: 'Коммерция',
            legalAddress: 'г. Ростов',
            canCreateRequisite: true,
            requisiteType: 'ORGANIZATION',
        });
        expect(result.issues[0].message).toContain(
            'Сегмент клиента «Бюджет» отличается от «Коммерция»',
        );
    });

    it('телефоны/почта специалиста — контакту, секретариат и почта компании — компании; приписки — в комментарий', () => {
        const result = groupImportRows([
            row({
                title: 'А',
                comment: 'Перезвонить',
                companyPhone: '+7 863 100-00-00',
                companyEmail: 'info@a.test',
                specialistMobilePhone: '+7 900 100-00-01, доп. личный',
                specialistEmail: 'ivan@a.test',
                fullName: 'Иванов Иван Иванович',
            }),
        ]);
        const company = result.companies[0];
        expect(company.phones.map(p => p.value)).toEqual(['+78631000000']);
        expect(company.emails).toEqual(['info@a.test']);
        expect(company.comment).toBe('Перезвонить\n+79001000001: доп. личный');
        expect(company.contacts[0]).toMatchObject({
            lastName: 'Иванов',
            name: 'Иван',
            secondName: 'Иванович',
            emails: ['ivan@a.test'],
            phones: [{ value: '+79001000001', key: '9001000001' }],
        });
    });

    it('контакты не склеиваются: каждая строка — свой контакт компании, даже при общем мобильном или почте', () => {
        const result = groupImportRows([
            row({
                title: 'А',
                fullName: 'Петрова Анна',
                specialistMobilePhone: '+7 900 000-00-01',
            }),
            row({
                title: 'А',
                fullName: 'Иванова Мария',
                specialistMobilePhone: '89000000001',
                specialistEmail: 'x@a.test',
            }),
            row({
                title: 'А',
                fullName: 'Петрова Анна',
                specialistEmail: 'X@A.test',
            }),
        ]);
        const contacts = result.companies[0].contacts;
        expect(contacts.map(c => c.rowNumbers)).toEqual([[2], [3], [4]]);
        expect(contacts[2].emails).toEqual(['x@a.test']);
        expect(result.issues).toEqual([]);
    });

    it('контакт без ФИО: Фамилия = должность, Имя = «—»; без должности — «Контакт» + компания', () => {
        const result = groupImportRows([
            row({
                title: 'А',
                position: 'Главный бухгалтер',
                specialistEmail: 'gb@a.test',
            }),
            row({ title: 'А', specialistEmail: 'x@a.test' }),
            row({ title: 'А' }),
        ]);
        expect(result.companies[0].contacts).toEqual([
            expect.objectContaining({
                lastName: 'Главный бухгалтер',
                name: CONTACT_NO_NAME,
                position: 'Главный бухгалтер',
            }),
            expect.objectContaining({
                lastName: 'А',
                name: CONTACT_FALLBACK_NAME,
                position: null,
            }),
        ]);
    });

    it('конкуренты компании — без повторов, нераспознанные по исходному тексту', () => {
        const result = groupImportRows([
            row({ title: 'А', competitor: 'Система Главбух 100' }),
            row({ title: 'А', competitor: 'Система Главбух 200' }),
            row({ title: 'А', competitor: 'Непонятно' }),
        ]);
        expect(
            result.companies[0].competitors.map(c => [c.brand, c.kit]),
        ).toEqual([
            ['action', 'Главбух'],
            ['other', null],
        ]);
    });
});
