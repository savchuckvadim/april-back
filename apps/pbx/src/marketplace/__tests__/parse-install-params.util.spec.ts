import {
    BITRIX_LOCAL_APP_STATUS,
    getExpiresAtIso,
    hasPortalContext,
    InstallChannel,
    isInstallable,
    parseExpiresIn,
    parseInstallParams,
    parseOpenParams,
} from '../lib/parse-install-params.util';

describe('parseInstallParams', () => {
    it('разбирает канал ONAPPINSTALL (токены в JSON-поле auth)', () => {
        const body = {
            event: 'ONAPPINSTALL',
            auth: JSON.stringify({
                access_token: 'at',
                refresh_token: 'rt',
                expires_in: 3600,
                application_token: 'app-token',
                domain: 'portal.bitrix24.ru',
                member_id: 'member-1',
            }),
        };
        const payload = parseInstallParams(body, undefined);

        expect(payload.channel).toBe(InstallChannel.EVENT);
        expect(payload.access_token).toBe('at');
        expect(payload.refresh_token).toBe('rt');
        expect(payload.expires_in).toBe(3600);
        expect(payload.application_token).toBe('app-token');
        expect(payload.domain).toBe('portal.bitrix24.ru');
        expect(payload.member_id).toBe('member-1');
        expect(isInstallable(payload)).toBe(true);
    });

    it.each([
        [
            'вложенный объект',
            {
                auth: {
                    access_token: 'at',
                    refresh_token: 'rt',
                    expires_in: '3600',
                    application_token: 'app-token',
                    domain: 'portal.bitrix24.ru',
                    member_id: 'member-1',
                    scope: 'crm,user',
                },
            },
        ],
        [
            'плоские ключи',
            {
                'auth[access_token]': 'at',
                'auth[refresh_token]': 'rt',
                'auth[expires_in]': '3600',
                'auth[application_token]': 'app-token',
                'auth[domain]': 'portal.bitrix24.ru',
                'auth[member_id]': 'member-1',
                'auth[scope]': 'crm,user',
            },
        ],
    ])('ONAPPINSTALL полями формы (%s): токены найдены', (_, fields) => {
        const payload = parseInstallParams(
            { event: 'ONAPPINSTALL', ...fields },
            undefined,
        );

        expect(payload).toEqual({
            channel: InstallChannel.EVENT,
            access_token: 'at',
            refresh_token: 'rt',
            expires_in: 3600,
            application_token: 'app-token',
            domain: 'portal.bitrix24.ru',
            member_id: 'member-1',
            scope: 'crm,user',
            lang: undefined,
        });
        expect(isInstallable(payload)).toBe(true);
    });

    it('ONAPPINSTALL: берёт DOMAIN/member_id/APPLICATION_TOKEN из запроса, если их нет в auth', () => {
        const body = {
            event: 'ONAPPINSTALL',
            auth: JSON.stringify({
                access_token: 'at',
                refresh_token: 'rt',
            }),
            member_id: 'member-2',
            APPLICATION_TOKEN: 'app-token',
        };
        const query = { DOMAIN: 'portal.bitrix24.ru', APP_SID: 'sid' };
        const payload = parseInstallParams(body, query);

        expect(payload.domain).toBe('portal.bitrix24.ru');
        expect(payload.member_id).toBe('member-2');
        expect(payload.application_token).toBe('app-token');
    });

    it('разбирает канал iframe PLACEMENT=DEFAULT (AUTH_ID/REFRESH_ID)', () => {
        const body = {
            PLACEMENT: 'DEFAULT',
            AUTH_ID: 'at',
            REFRESH_ID: 'rt',
            AUTH_EXPIRES: '3600',
            member_id: 'member-3',
            APPLICATION_TOKEN: 'app-token',
        };
        const query = { DOMAIN: 'portal.bitrix24.ru' };
        const payload = parseInstallParams(body, query);

        expect(payload.channel).toBe(InstallChannel.PLACEMENT);
        expect(payload.access_token).toBe('at');
        expect(payload.refresh_token).toBe('rt');
        expect(payload.expires_in).toBe(3600);
        expect(payload.application_token).toBe('app-token');
        expect(isInstallable(payload)).toBe(true);
    });

    it('неизвестный канал: UNKNOWN и isInstallable=false', () => {
        const payload = parseInstallParams({ foo: 'bar' }, undefined);
        expect(payload.channel).toBe(InstallChannel.UNKNOWN);
        expect(isInstallable(payload)).toBe(false);
    });

    it('битый JSON в auth не роняет разбор', () => {
        const payload = parseInstallParams(
            { event: 'ONAPPINSTALL', auth: '{broken' },
            { DOMAIN: 'portal.bitrix24.ru' },
        );
        expect(payload.channel).toBe(InstallChannel.EVENT);
        expect(payload.access_token).toBeUndefined();
        expect(isInstallable(payload)).toBe(false);
    });

    it('пустые строки игнорируются (значение не считается заданным)', () => {
        const payload = parseInstallParams(
            { PLACEMENT: 'DEFAULT', AUTH_ID: '', REFRESH_ID: 'rt' },
            { DOMAIN: 'portal.bitrix24.ru' },
        );
        expect(payload.access_token).toBeUndefined();
        expect(isInstallable(payload)).toBe(false);
    });
});

describe('parseInstallParams: реальный payload живого теста 2026-07-14', () => {
    it('iframe-канал: APPLICATION_TOKEN из body приоритетнее APP_SID из query; APPLICATION_SCOPE → scope', () => {
        // фактические поля из BitrixInbound-лога установки april-dev.bitrix24.ru
        const body = {
            AUTH_ID: '9577at',
            AUTH_EXPIRES: '3600',
            REFRESH_ID: '85f6rt',
            SERVER_ENDPOINT: 'https://oauth.bitrix24.tech/rest/',
            APPLICATION_TOKEN: 'af8f-real-application-token',
            APPLICATION_SCOPE: 'crm,task,placement,user_brief',
            member_id: '30aedf93f9c0e53a21143710eba8d95f',
            status: 'S',
            PLACEMENT: 'DEFAULT',
            PLACEMENT_OPTIONS: '{"any":"121/"}',
        };
        const query = {
            DOMAIN: 'april-dev.bitrix24.ru',
            PROTOCOL: '1',
            LANG: 'ru',
            APP_SID: '99a3-session-sid',
        };

        const payload = parseInstallParams(body, query);

        expect(payload.channel).toBe(InstallChannel.PLACEMENT);
        // ключевое: НЕ сессионный APP_SID, а настоящий APPLICATION_TOKEN
        expect(payload.application_token).toBe('af8f-real-application-token');
        expect(payload.scope).toBe('crm,task,placement,user_brief');
        expect(payload.domain).toBe('april-dev.bitrix24.ru');
        expect(payload.member_id).toBe('30aedf93f9c0e53a21143710eba8d95f');
        expect(payload.lang).toBe('ru');
        expect(payload.app_status).toBe('S');
        expect(isInstallable(payload)).toBe(true);
    });

    it.each([
        ['вложенный объект', { auth: { status: BITRIX_LOCAL_APP_STATUS } }],
        ['плоские ключи', { 'auth[status]': BITRIX_LOCAL_APP_STATUS }],
    ])('событие установки: вид приложения из auth (%s)', (_, auth) => {
        const payload = parseInstallParams(
            { event: 'ONAPPINSTALL', ...auth },
            undefined,
        );
        expect(payload.app_status).toBe(BITRIX_LOCAL_APP_STATUS);
    });

    it('без APPLICATION_TOKEN ключа приложения нет: APP_SID — ID сеанса, он каждый раз новый', () => {
        const body = { AUTH_ID: 'at', REFRESH_ID: 'rt' };
        const query = { DOMAIN: 'portal.bitrix24.ru', APP_SID: 'sid' };

        expect(
            parseInstallParams({ ...body, PLACEMENT: 'DEFAULT' }, query)
                .application_token,
        ).toBeUndefined();
        expect(parseOpenParams(body, query).application_token).toBeUndefined();
    });
});

describe('адрес портала в запросе', () => {
    it.each([
        ['Portal.Bitrix24.ru', 'portal.bitrix24.ru'],
        ['https://portal.bitrix24.ru/', 'portal.bitrix24.ru'],
        ['portal.bitrix24.ru/crm/deal/', 'portal.bitrix24.ru'],
        ['user@portal.bitrix24.ru', undefined],
        ['не адрес', undefined],
    ])('DOMAIN=%s → %s', (raw, expected) => {
        const query = { DOMAIN: raw };
        expect(parseOpenParams({}, query).domain).toBe(expected);
        expect(parseInstallParams({ PLACEMENT: 'DEFAULT' }, query).domain).toBe(
            expected,
        );
        expect(
            parseInstallParams(
                { event: 'ONAPPINSTALL', auth: { domain: raw } },
                undefined,
            ).domain,
        ).toBe(expected);
    });
});

describe('hasPortalContext', () => {
    const full = {
        channel: InstallChannel.OPEN,
        domain: 'portal.bitrix24.ru',
        member_id: 'member-1',
        access_token: 'at',
    };

    it('портал и токен названы — запрос можно проверять', () => {
        expect(hasPortalContext(full)).toBe(true);
    });

    it.each(['domain', 'member_id', 'access_token'])('нет %s — нельзя', key => {
        expect(hasPortalContext({ ...full, [key]: undefined })).toBe(false);
    });
});

describe('parseOpenParams', () => {
    it('разбирает открытие плейсмента с любым PLACEMENT (не только DEFAULT)', () => {
        const payload = parseOpenParams(
            {
                AUTH_ID: 'at',
                REFRESH_ID: 'rt',
                AUTH_EXPIRES: '3600',
                member_id: 'member-1',
                PLACEMENT: 'CRM_DEAL_DETAIL_TAB',
                PLACEMENT_OPTIONS: '{"ID":"5"}',
            },
            { DOMAIN: 'portal.bitrix24.ru' },
        );

        expect(payload.channel).toBe(InstallChannel.OPEN);
        expect(payload.access_token).toBe('at');
        expect(payload.placement).toBe('CRM_DEAL_DETAIL_TAB');
        expect(payload.placementOptions).toBe('{"ID":"5"}');
        expect(isInstallable(payload)).toBe(true);
    });

    it('вид приложения — из поля status (L — локальное, S — из Маркета)', () => {
        const open = (status?: string) =>
            parseOpenParams(
                { AUTH_ID: 'at', ...(status ? { status } : {}) },
                undefined,
            ).app_status;
        expect(open('L')).toBe(BITRIX_LOCAL_APP_STATUS);
        expect(open('S')).toBe('S');
        expect(open()).toBeUndefined();
    });

    it('открытие без токенов: isInstallable=false', () => {
        const payload = parseOpenParams({}, { DOMAIN: 'portal.bitrix24.ru' });
        expect(isInstallable(payload)).toBe(false);
    });
});

describe('parseExpiresIn', () => {
    it('число и числовая строка → число; мусор → undefined', () => {
        expect(parseExpiresIn(3600)).toBe(3600);
        expect(parseExpiresIn('3600')).toBe(3600);
        expect(parseExpiresIn('abc')).toBeUndefined();
        expect(parseExpiresIn(undefined)).toBeUndefined();
    });
});

describe('getExpiresAtIso', () => {
    it('считает ISO-дату от переданного now; дефолт 3600 секунд', () => {
        const now = Date.UTC(2026, 0, 1, 0, 0, 0);
        expect(getExpiresAtIso(60, now)).toBe('2026-01-01T00:01:00.000Z');
        expect(getExpiresAtIso(undefined, now)).toBe(
            '2026-01-01T01:00:00.000Z',
        );
    });
});
