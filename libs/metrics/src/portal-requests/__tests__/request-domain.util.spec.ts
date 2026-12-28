import { requestDomainOf } from '../request-domain.util';

const DOMAIN = 'client.bitrix24.ru';

describe('домен портала в запросе', () => {
    it('сессия портала главнее тела и считается проверенной', () => {
        expect(
            requestDomainOf({
                user: { domain: DOMAIN },
                body: { domain: 'other.bitrix24.ru' },
            }),
        ).toEqual({ domain: DOMAIN, verified: true });
    });

    it.each([
        ['тело', { body: { domain: DOMAIN } }],
        ['хук Битрикса', { body: { auth: { domain: DOMAIN } } }],
        ['строка запроса', { query: { domain: DOMAIN } }],
        ['фрейм Битрикса', { query: { DOMAIN } }],
        ['путь', { params: { domain: DOMAIN } }],
    ])('%s — домен есть, но не проверен', (_where, request) => {
        expect(requestDomainOf(request)).toEqual({
            domain: DOMAIN,
            verified: false,
        });
    });

    it.each([
        ['пустой запрос', {}],
        ['тело не объект', { body: 'domain' }],
        ['домен не строка', { body: { domain: { a: 1 } } }],
        ['домен пустой', { body: { domain: '' } }],
        ['сессия без домена (админка)', { user: { login: 'admin' } }],
    ])('%s — запрос не про портал', (_case, request) => {
        expect(requestDomainOf(request)).toBeUndefined();
    });
});
