import { groupImportRows } from '../company-group.builder';
import { resetRowCounter, row } from './import-row.fixture';

/** Выгрузка по лицензиям: строка = человек + продукт конкурента + сумма. */
describe('groupImportRows: лицензии конкурента', () => {
    beforeEach(() => {
        resetRowCounter();
    });

    it('конкуренты компании — без повторов исходного текста, а не бренда и комплекта', () => {
        const result = groupImportRows([
            row({ title: 'А', competitor: 'Система Главбух 100' }),
            row({ title: 'А', competitor: 'система главбух 100' }),
            row({ title: 'А', competitor: 'КСС "Система Главбух"' }),
            row({ title: 'А', competitor: 'Непонятно' }),
        ]);
        expect(result.companies[0].competitors.map(c => c.raw)).toEqual([
            'Система Главбух 100',
            'КСС "Система Главбух"',
            'Непонятно',
        ]);
    });

    it('у контакта — сумма, валюта и конкурент своей строки; без данных специалиста контакта нет', () => {
        const result = groupImportRows([
            row({
                title: 'А',
                fullName: 'Тестова Анна',
                amount: '100',
                currency: 'USD',
                competitor: 'Непонятно',
            }),
            row({ title: 'А', position: 'Юрист' }),
            row({ title: 'А', amount: '50', competitor: 'Другое' }),
        ]);
        const contacts = result.companies[0].contacts;
        expect(contacts).toHaveLength(2);
        expect(contacts[0]).toMatchObject({ amount: 100, currency: 'USD' });
        expect(contacts[0].competitors?.map(c => c.raw)).toEqual(['Непонятно']);
        expect(contacts[1]).toMatchObject({
            amount: null,
            currency: 'RUB',
            competitors: [],
        });
    });

    it('строки по конкурентам идут в комментарии после комментариев файла и приписок', () => {
        const result = groupImportRows([
            row({
                title: 'А',
                comment: 'Перезвонить',
                specialistMobilePhone: '+7 900 000-00-01, доп. личный',
                fullName: 'Тестова Анна',
                competitor: 'Первый',
            }),
            row({ title: 'А', position: 'Юрист', competitor: 'Второй' }),
        ]);
        expect(result.companies[0].comment).toBe(
            'Перезвонить\n+79000000001: доп. личный\nТестова Анна — Первый\nЮрист — Второй',
        );
    });

    it('три лицензии одной компании: сумма, контакты и комментарий', () => {
        const licences = [
            {
                position: 'Бухгалтер',
                fullName: 'Тестова Ирина Сергеевна',
                competitor:
                    'ЭС "Госфинансы". Для бюджетных учреждений. 12 мес.',
                amount: '169387',
            },
            {
                position: 'Юрист',
                fullName: 'Пробный Олег Иванович',
                competitor: 'КСС "Система Юрист". 12 мес.',
                amount: '136884',
            },
            {
                position: 'Кадровик',
                fullName: 'Образцова Нина Петровна',
                competitor: 'Система Кадры Плюс. 12 мес.',
                amount: '220093',
            },
        ];
        const result = groupImportRows(
            licences.map(values => row({ title: 'ФГБУЗ ЦМСЧ №38', ...values })),
        );
        const company = result.companies[0];
        expect(company).toMatchObject({ amount: 526364, currency: 'RUB' });
        expect(
            company.contacts.map(c => [c.amount, c.competitors?.[0]?.raw]),
        ).toEqual(licences.map(l => [Number(l.amount), l.competitor]));
        expect(company.competitors).toHaveLength(3);
        expect(company.comment?.split('\n')).toEqual([
            'Бухгалтер Тестова Ирина Сергеевна — ЭС "Госфинансы". Для бюджетных учреждений. 12 мес. — 169 387 ₽',
            'Юрист Пробный Олег Иванович — КСС "Система Юрист". 12 мес. — 136 884 ₽',
            'Кадровик Образцова Нина Петровна — Система Кадры Плюс. 12 мес. — 220 093 ₽',
        ]);
        expect(result.issues).toEqual([]);
    });
});
