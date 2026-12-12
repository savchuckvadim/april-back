import { isValidInn } from '@lib/portal-lib/pbx-duplicate/lib/normalize.util';
import { parseInn } from '../../normalize/inn.util';
import { parsePhoneCell } from '../../normalize/phone-cell.util';
import { getImportColumn, IMPORT_COLUMNS } from '../import-column.const';

/** ИНН Сбербанка — стоял в примере шаблона до 12.12.2026. */
const REAL_SBERBANK_INN = '7707083893';

describe('IMPORT_COLUMNS: строка-пример шаблона', () => {
    it('ИНН — выдуманный, но с верной контрольной суммой (реквизит «Организация»)', () => {
        const example = getImportColumn('inn').example;

        expect(example).not.toBe(REAL_SBERBANK_INN);
        expect(isValidInn(example)).toBe(true);
        expect(parseInn(example)).toEqual({
            kind: 'valid',
            inn: example,
            requisiteType: 'ORGANIZATION',
            padded: false,
        });
    });

    it('телефоны — явно выдуманные (000-00-0x): мобильный на 9, городские — нет; разбираются как номера', () => {
        const phoneKeys = [
            'specialistCityPhone',
            'specialistMobilePhone',
            'companyPhone',
        ] as const;

        expect(getImportColumn('specialistMobilePhone').example).toMatch(
            /^\+7 9/,
        );
        expect(getImportColumn('specialistCityPhone').example).not.toMatch(
            /^\+7 9/,
        );
        for (const key of phoneKeys) {
            const example = getImportColumn(key).example;
            expect(example).toMatch(/^\+7 (900|495) 000-00-0\d$/);
            expect(parsePhoneCell(example).phones).toHaveLength(1);
        }
    });

    it('почты — только на домене example.ru', () => {
        const emails = IMPORT_COLUMNS.map(column => column.example).filter(
            example => example.includes('@'),
        );

        expect(emails.length).toBeGreaterThan(0);
        for (const email of emails) expect(email).toMatch(/@example\.ru$/);
    });
});
