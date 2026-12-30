import { isBitrixCloudHost, portalHost } from '../lib/portal-address.util';

describe('portalHost (адрес портала из запроса)', () => {
    it.each([
        ['portal.bitrix24.ru', 'portal.bitrix24.ru'],
        [' Portal.Bitrix24.RU ', 'portal.bitrix24.ru'],
        ['https://portal.bitrix24.ru', 'portal.bitrix24.ru'],
        ['https://portal.bitrix24.ru/crm/deal/', 'portal.bitrix24.ru'],
        ['crm.company.ru', 'crm.company.ru'],
    ])('%s → %s', (raw, expected) => {
        expect(portalHost(raw)).toBe(expected);
    });

    it.each([
        undefined,
        null,
        '',
        'portal',
        'user@portal.bitrix24.ru',
        'portal.bitrix24.ru:8080',
        'portal.bitrix24.ru?x=1',
        'portal .bitrix24.ru',
    ])('%s — не адрес портала', raw => {
        expect(portalHost(raw)).toBeNull();
    });
});

describe('isBitrixCloudHost (портал в облаке Битрикс24)', () => {
    it.each(['portal.bitrix24.ru', 'b24-abc1.bitrix24.by', 'x.bitrix24.kz'])(
        '%s — облако',
        host => {
            expect(isBitrixCloudHost(host)).toBe(true);
        },
    );

    it.each([
        'crm.company.ru',
        'bitrix24.ru',
        'portal.bitrix24.ru.company.com',
        'portal-bitrix24.ru',
        'a.b.bitrix24.ru',
        'portal.bitrix24.site',
    ])('%s — не облачный портал', host => {
        expect(isBitrixCloudHost(host)).toBe(false);
    });
});
