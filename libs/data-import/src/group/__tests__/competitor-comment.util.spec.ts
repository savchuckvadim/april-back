import { competitorCommentLines } from '../competitor-comment.util';
import { resetRowCounter, row } from './import-row.fixture';

/** Вторая строка, чтобы список не был пустым из-за «меньше двух». */
const other = () => row({ competitor: 'Другой' });

describe('competitorCommentLines', () => {
    beforeEach(() => {
        resetRowCounter();
    });

    it('должность, ФИО, конкурент и сумма', () => {
        const [line] = competitorCommentLines([
            row({
                position: 'Бухгалтер',
                fullName: 'Тестова Ирина Сергеевна',
                competitor: 'ЭС "Госфинансы". 12 мес.',
                amount: '88035',
            }),
            other(),
        ]);
        expect(line).toBe(
            'Бухгалтер Тестова Ирина Сергеевна — ЭС "Госфинансы". 12 мес. — 88 035 ₽',
        );
    });

    it('чего нет — того нет: должность, ФИО, телефон, почта, ничего', () => {
        expect(
            competitorCommentLines([
                row({ position: 'Юрист', competitor: 'А' }),
                row({ fullName: 'Тестова Анна', competitor: 'Б' }),
                row({
                    specialistMobilePhone: '+7 900 000-00-01',
                    specialistEmail: 'a@a.test',
                    competitor: 'В',
                }),
                row({ specialistEmail: 'b@a.test', competitor: 'Г' }),
                row({ competitor: 'Д' }),
                row({ position: 'Без конкурента', amount: '1' }),
            ]),
        ).toEqual([
            'Юрист — А',
            'Тестова Анна — Б',
            '+79000000001 — В',
            'b@a.test — Г',
            'Д',
        ]);
    });

    it('копейки — только если есть; знаки валют', () => {
        const lines = competitorCommentLines(
            [
                ['12500,50', 'RUB'],
                ['1000000', 'USD'],
                ['5', 'EUR'],
                ['6', 'KZT'],
                ['7', 'BYN'],
            ].map(([amount, currency]) =>
                row({ competitor: 'К', amount, currency }),
            ),
        );
        expect(lines).toEqual([
            'К — 12 500,50 ₽',
            'К — 1 000 000 $',
            'К — 5 €',
            'К — 6 ₸',
            'К — 7 бел. руб.',
        ]);
    });

    it('меньше двух разных строк — пусто', () => {
        expect(competitorCommentLines([other()])).toEqual([]);
        expect(competitorCommentLines([other(), other()])).toEqual([]);
        expect(competitorCommentLines([other(), row({})])).toEqual([]);
    });
});
