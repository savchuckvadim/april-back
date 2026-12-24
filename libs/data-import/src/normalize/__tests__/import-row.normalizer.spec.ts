import {
    IMPORT_COLUMN_KEYS,
    ImportColumnKey,
} from '../../columns/import-column.const';
import { normalizeImportRow } from '../import-row.normalizer';

const parsed = (values: Partial<Record<ImportColumnKey, string>>) => ({
    rowNumber: 7,
    values: Object.fromEntries(
        IMPORT_COLUMN_KEYS.map(key => [key, values[key] ?? '']),
    ) as Record<ImportColumnKey, string>,
});

describe('normalizeImportRow', () => {
    it('ИП: тип реквизита и ФИО из названия', () => {
        const row = normalizeImportRow(
            parsed({ title: 'ИП ТЕСТОВА МАРИЯ ИВАНОВНА', inn: '616100000015' }),
        );
        expect(row).toMatchObject({
            inn: '616100000015',
            requisiteType: 'IP',
            ipPerson: {
                lastName: 'Тестова',
                name: 'Мария',
                secondName: 'Ивановна',
            },
            currency: 'RUB',
            issues: [],
        });
    });

    it('неверный ИНН — ошибка строки, но строка остаётся, ИНН сырым в тексте', () => {
        const row = normalizeImportRow(
            parsed({ title: 'Рога', inn: '1234567890' }),
        );
        expect(row.title).toBe('Рога');
        expect(row.inn).toBeNull();
        expect(row.issues).toHaveLength(1);
        expect(row.issues[0]).toMatchObject({ rowNumber: 7, level: 'error' });
        expect(row.issues[0].message).toContain('ИНН «1234567890» неверный');
    });

    it('нет названия — ошибка строки', () => {
        const row = normalizeImportRow(parsed({ inn: '6161000010' }));
        expect(row.title).toBeNull();
        expect(row.issues[0].level).toBe('error');
        expect(row.issues[0].message).toContain('Нет названия');
    });

    it('плохие сумма, валюта, почта, телефон — предупреждения; ФИО «И О Ф» — предупреждение', () => {
        const row = normalizeImportRow(
            parsed({
                title: 'Рога',
                amount: 'договорная',
                currency: 'фунты',
                specialistEmail: 'нет почты',
                companyPhone: '12-34',
                fullName: 'Нина Николаевна Бреусова',
            }),
        );
        expect(row.amount).toBeNull();
        expect(row.currency).toBe('RUB');
        expect(row.issues.map(i => i.level)).toEqual([
            'warning',
            'warning',
            'warning',
            'warning',
            'warning',
            'warning',
        ]);
        expect(row.issues.map(i => i.message).join('\n')).toMatch(
            /Имя Отчество Фамилия[\s\S]*Сумма «договорная»/,
        );
    });

    it('конкурент сопоставляется, пустая строка контакта не создаёт', () => {
        const row = normalizeImportRow(
            parsed({
                title: 'Рога',
                competitor: 'Система Главбух 59336,2',
                amount: '59336,2',
            }),
        );
        expect(row.competitor).toMatchObject({
            brand: 'action',
            kit: 'Главбух',
        });
        expect(row.amount).toBe(59336.2);
        expect(row.contact).toBeNull();
    });
});

describe('сумма с лишними знаками', () => {
    it('знак рубля потерялся в кодировке — сумму всё равно грузим', () => {
        const row = normalizeImportRow(
            parsed({ title: 'Рога', amount: '267 435 ?', currency: 'RUB' }),
        );

        expect(row.amount).toBe(267435);
        expect(row.issues).toEqual([]);
    });

    it('приписка рядом с числом — грузим и предупреждаем', () => {
        const row = normalizeImportRow(
            parsed({
                title: 'Рога',
                amount: 'от 54 000 в год',
                currency: 'RUB',
            }),
        );

        expect(row.amount).toBe(54000);
        expect(row.issues.map(i => i.message).join()).toMatch(
            /лишние знаки убрали, загрузим 54000/,
        );
    });

    it('два числа в ячейке — не выбираем за человека', () => {
        const row = normalizeImportRow(
            parsed({
                title: 'Рога',
                amount: '54 000 / 60 000',
                currency: 'RUB',
            }),
        );

        expect(row.amount).toBeNull();
        expect(row.issues.map(i => i.message).join()).toMatch(
            /несколько чисел/,
        );
    });
});
