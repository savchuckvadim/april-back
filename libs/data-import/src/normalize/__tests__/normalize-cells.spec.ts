import { parseEmailCell } from '../email-cell.util';
import { parseInn } from '../inn.util';
import {
    AMOUNT_PARSE,
    parseAmount,
    parseAmountFlexible,
    parseCurrency,
} from '../money.util';
import { parseIpName, parsePersonName } from '../person-name.util';
import { isMobileKey, parsePhoneCell } from '../phone-cell.util';

describe('parsePhoneCell', () => {
    it('номер с припиской после запятой → номер + заметка', () => {
        expect(parsePhoneCell('+7 928 213-22-88 , доп. личный')).toEqual({
            phones: [{ value: '+79282132288', key: '9282132288' }],
            notes: ['+79282132288: доп. личный'],
            invalid: [],
        });
    });

    it('несколько номеров в ячейке, 8 и +7 схлопываются', () => {
        const result = parsePhoneCell(
            '8 (863) 231-70-82; +7 863 231-70-82 / 89281112233',
        );
        expect(result.phones.map(p => p.value)).toEqual([
            '+78632317082',
            '+79281112233',
        ]);
    });

    it('приписка в том же куске: «доб. 123» не считается номером', () => {
        const result = parsePhoneCell('8(863)231-70-82 доб. 123');
        expect(result.phones).toHaveLength(1);
        expect(result.notes).toEqual(['+78632317082: доб. 123']);
    });

    it('склеенные без разделителя номера режутся по 11 цифр', () => {
        const result = parsePhoneCell('8 928 111 22 33 8 928 444 55 66');
        expect(result.phones.map(p => p.key)).toEqual([
            '9281112233',
            '9284445566',
        ]);
    });

    it('короткий номер и текст без номера — в invalid', () => {
        expect(parsePhoneCell('231-70-82').invalid).toEqual(['231-70-82']);
        expect(parsePhoneCell('нет').invalid).toEqual(['нет']);
        expect(parsePhoneCell('')).toEqual({
            phones: [],
            notes: [],
            invalid: [],
        });
    });

    it('иностранный номер пишется как есть с «+»', () => {
        expect(parsePhoneCell('+375 29 123-45-67').phones[0].value).toBe(
            '+375291234567',
        );
    });

    it('мобильный — ключ на 9', () => {
        expect(isMobileKey('9281112233')).toBe(true);
        expect(isMobileKey('8632317082')).toBe(false);
    });
});

describe('parseEmailCell', () => {
    it('несколько адресов, регистр, mailto и мусор', () => {
        expect(
            parseEmailCell(
                'Ivan@Mail.RU; mailto:a@b.test, мусор,  ivan@mail.ru',
            ),
        ).toEqual({
            emails: ['ivan@mail.ru', 'a@b.test'],
            invalid: ['мусор'],
        });
    });
});

describe('parseInn', () => {
    it.each([
        ['6161000010', 'ORGANIZATION'],
        ['616100000015', 'IP'],
        [' 6161-000-010 ', 'ORGANIZATION'],
    ] as const)('%s → %s', (raw, type) => {
        expect(parseInn(raw)).toMatchObject({
            kind: 'valid',
            requisiteType: type,
            padded: false,
        });
    });

    it('Excel съел ведущий ноль: 9 и 11 цифр дополняются', () => {
        expect(parseInn('616100002')).toEqual({
            kind: 'valid',
            inn: '0616100002',
            requisiteType: 'ORGANIZATION',
            padded: true,
        });
        expect(parseInn('16100000280')).toMatchObject({
            kind: 'valid',
            inn: '016100000280',
            requisiteType: 'IP',
        });
    });

    it('неверная длина и контрольная сумма — invalid с причиной, ИНН сырой', () => {
        expect(parseInn('12345')).toEqual({
            kind: 'invalid',
            raw: '12345',
            reason: 'в нём 5 цифр, а нужно 10 (организация) или 12 (ИП)',
        });
        const badSum = parseInn('1234567890');
        expect(badSum.kind === 'invalid' && badSum.reason).toContain(
            'контрольная сумма',
        );
        expect(parseInn('нет')).toMatchObject({
            kind: 'invalid',
            reason: 'в нём нет цифр',
        });
        expect(parseInn('  ')).toEqual({ kind: 'empty' });
    });
});

describe('ФИО', () => {
    it('ИП капсом → Фамилия / Имя / Отчество в обычном регистре', () => {
        expect(parseIpName('ИП ТАСКИНА ЕЛЕНА АЛЕКСАНДРОВНА')).toEqual({
            person: {
                lastName: 'Таскина',
                name: 'Елена',
                secondName: 'Александровна',
            },
            suspiciousOrder: false,
        });
    });

    it('ИП не из трёх слов — целиком в Имя', () => {
        expect(parseIpName('ИП Иванов-Петров Иван')?.person).toEqual({
            lastName: null,
            name: 'Иванов-Петров Иван',
            secondName: null,
        });
        expect(
            parseIpName('Индивидуальный предприниматель Сидоров')?.person.name,
        ).toBe('Сидоров');
    });

    it('«Имя Отчество Фамилия» не переставляем, но помечаем', () => {
        expect(parsePersonName('Нина Николаевна Бреусова')).toEqual({
            person: {
                lastName: 'Нина',
                name: 'Николаевна',
                secondName: 'Бреусова',
            },
            suspiciousOrder: true,
        });
    });

    it('2 слова → Фамилия Имя, 1 → Имя, больше 3 → целиком', () => {
        expect(parsePersonName('петрова анна')?.person).toEqual({
            lastName: 'Петрова',
            name: 'Анна',
            secondName: null,
        });
        expect(parsePersonName('Анна')?.person).toEqual({
            lastName: null,
            name: 'Анна',
            secondName: null,
        });
        expect(parsePersonName('Оглы Мамед Али Оглы')?.person.name).toBe(
            'Оглы Мамед Али Оглы',
        );
        expect(parsePersonName('  ')).toBeNull();
    });
});

describe('деньги', () => {
    it.each([
        ['106171,8', 106171.8],
        ['1 200,50 ₽', 1200.5],
        ['1,200.50', 1200.5],
        ['1.200.000', 1200000],
        ['12 500', 12500],
        ['1\u00a0200,50', 1200.5],
        ['100 руб.', 100],
        // «₽» после CSV в Windows-1251 (garantservisvoronezh, 17.12.2026)
        ['54 000,00 ?', 54000],
        ['267 435 ?', 267435],
        ['? 198 000', 198000],
        ['', null],
    ])('«%s» → %s', (raw, expected) => {
        expect(parseAmount(raw)).toBe(expected);
    });

    it('мусор → NaN', () => {
        expect(parseAmount('договорная')).toBeNaN();
        // «?» внутри числа — не знак валюты, а потерянный символ
        expect(parseAmount('12?34')).toBeNaN();
    });

    it.each([
        ['', 'RUB'],
        ['руб.', 'RUB'],
        ['₽', 'RUB'],
        ['RUB', 'RUB'],
        ['Рубли', 'RUB'],
        ['$', 'USD'],
        ['евро', 'EUR'],
        ['тенге', 'KZT'],
        ['фунты', null],
    ])('валюта «%s» → %s', (raw, expected) => {
        expect(parseCurrency(raw)).toBe(expected);
    });
});

/*
 * Клиент выгружает сумму с чем угодно рядом. Терять из-за приписки всю
 * сумму хуже, чем загрузить число и предупредить (решение владельца
 * 21.12.2026; повод — 485 компаний без суммы из-за «?» вместо «₽»).
 */
describe('parseAmountFlexible — сумма «как получится»', () => {
    it.each([
        ['267 435 ?', 267435],
        ['54 000,00 ₽', 54000],
        ['106171,8', 106171.8],
        ['1.200.000', 1200000],
        ['-5 000', -5000],
    ])('«%s» — число как есть', (raw, value) => {
        expect(parseAmountFlexible(raw)).toEqual({
            value,
            status: AMOUNT_PARSE.exact,
        });
    });

    it.each([
        ['от 54 000 в год', 54000],
        ['54000 (в месяц)', 54000],
    ])('«%s» — лишнее отбрасываем и предупреждаем', (raw, value) => {
        expect(parseAmountFlexible(raw)).toEqual({
            value,
            status: AMOUNT_PARSE.cleaned,
        });
    });

    it.each(['54 000 / 60 000', '12?34'])(
        '«%s» — несколько чисел, выбирать за человека не будем',
        raw => {
            expect(parseAmountFlexible(raw)).toEqual({
                value: null,
                status: AMOUNT_PARSE.ambiguous,
            });
        },
    );

    it('без цифр — не сумма', () => {
        expect(parseAmountFlexible('договорная')).toEqual({
            value: null,
            status: AMOUNT_PARSE.nonNumeric,
        });
    });

    it.each(['', '   ', null, undefined])(
        'пусто (%s) — грузить нечего',
        raw => {
            expect(parseAmountFlexible(raw)).toEqual({
                value: null,
                status: AMOUNT_PARSE.empty,
            });
        },
    );
});
