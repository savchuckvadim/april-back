import { BitrixAuthServerClient } from '../clients/bitrix-auth-server.client';
import {
    BX_NETWORK_ERROR,
    MarketplaceBxCallResult,
    MarketplaceBxClient,
    MarketplaceBxMethod,
} from '../clients/marketplace-bx.client';

function setup(response: MarketplaceBxCallResult) {
    const bx = { call: jest.fn().mockResolvedValue(response) };
    const client = new BitrixAuthServerClient(
        bx as unknown as MarketplaceBxClient,
    );
    return { client, bx };
}

describe('BitrixAuthServerClient (чей это токен)', () => {
    it('спрашивает app.info у сервера авторизации, а не у портала', async () => {
        const { client, bx } = setup({
            ok: true,
            result: {
                client_id: 'local.abc',
                install: {
                    uri: 'https://Portal.bitrix24.ru',
                    member_id: 'member-1',
                },
            },
        });

        await expect(client.findTokenOwner('at')).resolves.toEqual({
            ok: true,
            owner: {
                host: 'portal.bitrix24.ru',
                memberId: 'member-1',
                clientId: 'local.abc',
            },
        });
        expect(bx.call).toHaveBeenCalledWith(
            'oauth.bitrix24.tech',
            'at',
            MarketplaceBxMethod.APP_INFO,
            {},
        );
    });

    it.each([
        ['пустой ответ', undefined],
        ['ответ без install', { scope: 'crm' }],
        [
            'поля не строки',
            { client_id: 5, install: { uri: 1, member_id: null } },
        ],
    ])('%s — владелец не назван, а не ошибка', async (_, result) => {
        const { client } = setup({ ok: true, result });

        await expect(client.findTokenOwner('at')).resolves.toEqual({
            ok: true,
            owner: { host: null, memberId: null, clientId: null },
        });
    });

    it('токен отвергнут — отказ', async () => {
        const { client } = setup({ ok: false, error: 'NO_AUTH_FOUND' });

        await expect(client.findTokenOwner('at')).resolves.toEqual({
            ok: false,
            unavailable: false,
        });
    });

    it.each([
        ['сеть недоступна', BX_NETWORK_ERROR],
        ['ответ без кода ошибки (502 с HTML)', undefined],
    ])('%s — сервер не ответил', async (_, error) => {
        const { client } = setup({ ok: false, error });

        await expect(client.findTokenOwner('at')).resolves.toEqual({
            ok: false,
            unavailable: true,
        });
    });
});
