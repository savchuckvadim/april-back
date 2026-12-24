import { buildContactFieldValues } from '../import-contact-fields.builder';
import { contact, fullMap } from './fixtures/write.fixtures';

const full = contact(2, {
    amount: 53085.9,
    currency: 'USD',
    competitors: [
        { raw: 'К+ Проф', brand: 'kons_plus', kit: 'Проф', recognized: true },
    ],
});

describe('buildContactFieldValues', () => {
    it('сумма, конкуренты (ID вариантов контакта), комплект и исходный текст', () => {
        expect(buildContactFieldValues(full, fullMap())).toEqual({
            UF_C_AMOUNT: '53085.9|USD',
            UF_C_CONC: [111],
            UF_C_KIT: 'Проф',
            UF_C_RAW: 'К+ Проф',
        });
    });

    it('полей контакта в карте нет — ничего не пишем', () => {
        const map = { ...fullMap(), fields: {} };
        expect(buildContactFieldValues(full, map)).toEqual({});
    });

    it('разбор до выкладки (без суммы и конкурентов) и пустая сумма — пусто', () => {
        expect(buildContactFieldValues(contact(2), fullMap())).toEqual({});
        expect(
            buildContactFieldValues(
                contact(2, { amount: null, competitors: [] }),
                fullMap(),
            ),
        ).toEqual({});
    });

    it('нет валюты — RUB', () => {
        expect(
            buildContactFieldValues(contact(2, { amount: 10 }), fullMap()),
        ).toEqual({ UF_C_AMOUNT: '10|RUB' });
    });

    it('нераспознанный бренд — «Другое»; нет и его — в список не пишем', () => {
        const unknown = contact(2, {
            competitors: [
                {
                    raw: 'Неведомое',
                    brand: 'other',
                    kit: null,
                    recognized: false,
                },
            ],
        });
        expect(buildContactFieldValues(unknown, fullMap())).toEqual({
            UF_C_CONC: [199],
            UF_C_RAW: 'Неведомое',
        });
        expect(
            buildContactFieldValues(unknown, {
                ...fullMap(),
                contactCompetitorItemIds: {},
            }),
        ).toEqual({ UF_C_RAW: 'Неведомое' });
    });
});
