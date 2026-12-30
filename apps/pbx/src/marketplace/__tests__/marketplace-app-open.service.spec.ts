import {
    InstallChannel,
    PortalRequest,
} from '../lib/parse-install-params.util';
import { MarketplaceAppOpenService } from '../services/marketplace-app-open.service';
import { MarketplaceOpenTokenService } from '../services/marketplace-open-token.service';
import {
    MarketplaceRequestVerifierService,
    RequestVerdict,
} from '../services/marketplace-request-verifier.service';
import {
    MarketplaceSessionService,
    PortalSessionState,
} from '../services/marketplace-session.service';

const REQUEST: PortalRequest = {
    channel: InstallChannel.OPEN,
    access_token: 'at',
    refresh_token: 'rt',
    domain: 'portal.bitrix24.ru',
    member_id: 'member-1',
};
const PROFILE = { ok: true, id: '7', isAdmin: true };
const ACCEPTED: RequestVerdict = {
    ok: true,
    request: REQUEST,
    profile: PROFILE,
    isFirstConnection: true,
};

function setup(verdict: RequestVerdict = ACCEPTED) {
    const verifier = { verify: jest.fn().mockResolvedValue(verdict) };
    const openToken = {
        store: jest.fn().mockResolvedValue({ status: 'success' }),
    };
    const sessions = {
        openSession: jest.fn().mockResolvedValue({
            ok: true,
            state: PortalSessionState.ACTIVE,
            code: 'one-time-code',
        }),
    };
    const service = new MarketplaceAppOpenService(
        verifier as unknown as MarketplaceRequestVerifierService,
        openToken as unknown as MarketplaceOpenTokenService,
        sessions as unknown as MarketplaceSessionService,
    );
    return { service, verifier, openToken, sessions };
}

describe('MarketplaceAppOpenService (открытие приложения)', () => {
    it('проверено: токены и сессия, кабинету — состояние и код', async () => {
        const { service, verifier, openToken, sessions } = setup();

        await expect(service.open(REQUEST)).resolves.toEqual({
            status: 'success',
            state: PortalSessionState.ACTIVE,
            code: 'one-time-code',
        });

        expect(verifier.verify).toHaveBeenCalledWith(REQUEST);
        expect(openToken.store).toHaveBeenCalledWith(REQUEST, {
            isFirstConnection: true,
        });
        expect(sessions.openSession).toHaveBeenCalledWith(REQUEST, PROFILE);
    });

    it('отказ: причина и текст для человека, в базу ничего не пишем', async () => {
        const { service, openToken, sessions } = setup({
            ok: false,
            reason: 'admin_required',
            message: 'Подключить может администратор',
        });

        await expect(service.open(REQUEST)).resolves.toEqual({
            status: 'fail',
            state: 'unauthorized',
            reason: 'admin_required',
            message: 'Подключить может администратор',
        });

        expect(openToken.store).not.toHaveBeenCalled();
        expect(sessions.openSession).not.toHaveBeenCalled();
    });

    it('открыли не из Битрикс24: своего текста нет, об этом говорит кабинет', async () => {
        const { service } = setup({
            ok: false,
            reason: 'no_context',
            message: 'Откройте приложение из Битрикс24',
        });

        const outcome = await service.open({ channel: InstallChannel.OPEN });

        expect(outcome).toMatchObject({
            state: 'unauthorized',
            reason: 'no_context',
        });
        expect(outcome.message).toBeUndefined();
    });

    it('запрос верный, но установка не сохранилась: сессии нет, причина названа', async () => {
        const { service, sessions } = setup();
        sessions.openSession.mockResolvedValue({
            ok: false,
            reason: 'not_installed',
        });

        await expect(service.open(REQUEST)).resolves.toEqual({
            status: 'fail',
            state: 'unauthorized',
            reason: 'not_installed',
        });
    });
});
