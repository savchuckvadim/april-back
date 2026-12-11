import { matchCompetitor } from '../competitor-match.util';
import { competitorBrandTitle } from '../competitor-brand.util';

describe('matchCompetitor', () => {
    it.each([
        // Консультант+
        ['конс', 'kons_plus', null],
        ['К+', 'kons_plus', null],
        ['к +', 'kons_plus', null],
        ['КП', 'kons_plus', null],
        ['Консультант плюс', 'kons_plus', null],
        ['КонсультантПлюс', 'kons_plus', null],
        ['«Консультант+»', 'kons_plus', null],
        ['Консультант плюс Проф', 'kons_plus', 'Проф'],
        ['Консультант + Эксперт', 'kons_plus', 'Эксперт'],
        ['К+ Проф', 'kons_plus', 'Проф'],
        [
            'Консультант плюс Бюджетные организации',
            'kons_plus',
            'Бюджетные организации',
        ],
        ['Консультант плюс Регион', 'kons_plus', 'Регион'],
        // Актион
        ['Система Главбух', 'action', 'Главбух'],
        ['Система Главбух 106171,8', 'action', 'Главбух'],
        ['"Система Главбух 82906,6"', 'action', 'Главбух'],
        [
            'Система Генеральный Директор 69986',
            'action',
            'Генеральный директор',
        ],
        ['Система Юрист', 'action', 'Юрист'],
        ['Система Госзаказ', 'action', 'Госзаказ'],
        ['Актион Кадры', 'action', 'Кадры'],
        ['Актион', 'action', null],
        ['Главбух', 'action', 'Главбух'],
        // Гарант другого партнёра
        ['ГАРАНТ-Максимум', 'garant_other', 'Максимум'],
        ['Гарант Офис', 'garant_other', 'Офис'],
        ['Чужой ГАРАНТ', 'garant_other', null],
        ['гарант', 'garant_other', null],
        // Прочие бренды
        ['Кодекс', 'kodex', null],
        ['Техэксперт', 'tech_expert', null],
        ['Контур.Норматив', 'kontur', null],
        ['1С ИТС', 'bitrix', null],
        ['1C:ИТС', 'bitrix', null],
        ['Моё дело', 'my_business', null],
        ['CaseLook', 'case_look', null],
        ['Аюдар-Инфо', 'audar_info', null],
    ] as const)('«%s» → %s / %s', (raw, brand, kit) => {
        expect(matchCompetitor(raw)).toMatchObject({
            brand,
            kit,
            recognized: true,
        });
    });

    it.each([
        'Система Привет',
        'Консалтинг Плюс',
        'Непонятная система',
        '12345',
    ])('«%s» не распознан → «Другое», исходный текст сохранён', raw => {
        expect(matchCompetitor(raw)).toEqual({
            raw,
            brand: 'other',
            kit: null,
            recognized: false,
        });
    });

    it('исходный текст очищается от лишних пробелов', () => {
        expect(matchCompetitor('  Система   Главбух ').raw).toBe(
            'Система Главбух',
        );
    });

    it('название бренда для людей — из items поля «Конкуренты»', () => {
        expect(competitorBrandTitle('garant_other')).toBe(
            'Гарант (другой партнёр)',
        );
        expect(competitorBrandTitle('kons_plus')).toBe('Консультант+');
    });
});
