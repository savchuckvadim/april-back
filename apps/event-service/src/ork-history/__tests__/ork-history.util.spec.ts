import {
    companyOnlyLinks,
    crmDateToPortalMs,
    extractCrmIds,
    isoToCrmDateTime,
    isoToPortalMs,
} from '../index';

describe('даты «ОРК История»', () => {
    it('ISO Битрикса → формат даты события', () => {
        expect(isoToCrmDateTime('2026-05-12T09:15:07+03:00')).toBe(
            '12.05.2026 09:15:07',
        );
    });

    it('пустая строка на мусор', () => {
        expect(isoToCrmDateTime('')).toBe('');
    });

    it('ISO и crm-формат одного момента дают одинаковые мс', () => {
        expect(isoToPortalMs('2026-05-12T09:15:07+03:00')).toBe(
            crmDateToPortalMs('12.05.2026 09:15:07'),
        );
    });
});

describe('привязки CRM задачи', () => {
    it('вынимает компанию/сделку/контакт из смешанных привязок', () => {
        expect(extractCrmIds(['D_172003', 'CO_98511', 'C_555'])).toEqual({
            companyId: 98511,
            dealId: 172003,
            contactId: 555,
        });
    });

    it('null при отсутствии', () => {
        expect(extractCrmIds([])).toEqual({
            companyId: null,
            dealId: null,
            contactId: null,
        });
    });

    it('поле «Компания» принимает только CO_', () => {
        expect(companyOnlyLinks(['D_1', 'CO_2', 'C_3'], null)).toEqual([
            'CO_2',
        ]);
    });

    it('фолбэк на companyId, если CO_ нет', () => {
        expect(companyOnlyLinks(['D_1'], 98511)).toEqual(['CO_98511']);
    });

    it('пусто без CO_ и без companyId', () => {
        expect(companyOnlyLinks(['D_1'], null)).toEqual([]);
    });
});
