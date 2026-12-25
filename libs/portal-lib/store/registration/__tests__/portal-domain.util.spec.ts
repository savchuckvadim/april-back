import { UserInputException } from '@lib/core/filters/user-input.exception';
import { parsePortalDomain, requirePortalDomain } from '../portal-domain.util';

describe('домен портала из того, что вписал человек', () => {
    it.each([
        ['company.bitrix24.ru'],
        ['  company.bitrix24.ru  '],
        ['Company.Bitrix24.RU'],
        ['https://company.bitrix24.ru'],
        ['HTTP://company.bitrix24.ru/'],
        ['//company.bitrix24.ru//'],
        ['https://company.bitrix24.ru/crm/deal/details/1/'],
        ['company.bitrix24.ru?IFRAME=Y'],
        ['company.bitrix24.ru#top'],
        ['https://company.bitrix24.ru:443/crm/'],
        ['company.bitrix24.ru:80'],
    ])('%s → company.bitrix24.ru', raw => {
        expect(parsePortalDomain(raw)).toBe('company.bitrix24.ru');
    });

    it.each([
        ['https://crm.my-company.ru/', 'crm.my-company.ru'],
        ['portal.company.com', 'portal.company.com'],
    ])('коробочный портал со своим доменом допустим: %s', (raw, domain) => {
        expect(parsePortalDomain(raw)).toBe(domain);
    });

    it.each([
        [''],
        ['   '],
        ['https://'],
        ['company'],
        ['Ромашка'],
        ['my company.bitrix24.ru'],
        ['company..bitrix24.ru'],
        ['-company.bitrix24.ru'],
        ['admin@company.bitrix24.ru'],
        ['company.bitrix24.ru:8080'],
    ])('не домен: «%s»', raw => {
        expect(parsePortalDomain(raw)).toBeNull();
    });

    it('requirePortalDomain: домен или ошибка ввода с введённым текстом', () => {
        expect(requirePortalDomain('https://Company.bitrix24.ru/')).toBe(
            'company.bitrix24.ru',
        );
        expect(() => requirePortalDomain(' Ромашка ')).toThrow(
            UserInputException,
        );
        expect(() => requirePortalDomain(' Ромашка ')).toThrow(
            '«Ромашка» не похоже на домен портала Битрикс24',
        );
    });
});
