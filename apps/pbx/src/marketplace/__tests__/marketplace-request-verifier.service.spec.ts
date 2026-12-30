import { MarketplaceAppSecretsResolver } from '@lib/marketplace-core';
import {
    BitrixAuthServerClient,
    TokenOwnerResult,
} from '../clients/bitrix-auth-server.client';
import { MarketplaceBxClient } from '../clients/marketplace-bx.client';
import {
    BitrixOpenPayload,
    InstallChannel,
} from '../lib/parse-install-params.util';
import { RequestRefusalReason } from '../lib/request-refusal.const';
import {
    KnownPortal,
    KnownPortalRepository,
} from '../persistence/known-portal.repository';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import {
    MarketplaceRequestVerifierService,
    RequestVerdict,
} from '../services/marketplace-request-verifier.service';
import { PortalRenameReporterService } from '../services/portal-rename-reporter.service';

const HOST = 'portal.bitrix24.ru';

const OPEN: BitrixOpenPayload = {
    channel: InstallChannel.OPEN,
    access_token: 'at',
    refresh_token: 'rt',
    domain: HOST,
    member_id: 'member-1',
    application_token: 'app-token',
    app_status: 'L',
};

const KNOWN = {
    id: BigInt(2),
    domain: HOST,
    memberId: 'member-1',
    install: { id: 'install-uuid' },
} as KnownPortal;

/** client_id приложения, ключи которого внесены порталу. */
const OWN_CLIENT_ID = 'local.own';

const ownerOf = (
    host: string | null,
    memberId: string | null,
    clientId: string | null = null,
) =>
    ({
        ok: true,
        owner: { host, memberId, clientId },
    }) satisfies TokenOwnerResult;

interface SetupInput {
    known?: KnownPortal | null;
    savedAppToken?: string | null;
    isAdmin?: boolean;
    profileOk?: boolean;
    owner?: TokenOwnerResult;
    hasLocalKeys?: boolean;
}

function setup({
    known = KNOWN,
    savedAppToken = 'app-token',
    isAdmin = false,
    profileOk = true,
    owner = ownerOf(HOST, 'member-1'),
    hasLocalKeys = true,
}: SetupInput = {}) {
    const knownPortals = { find: jest.fn().mockResolvedValue(known) };
    const installs = {
        getApplicationToken: jest.fn().mockReturnValue(savedAppToken),
    };
    const appSecrets = {
        hasLocalKeys: jest.fn().mockResolvedValue(hasLocalKeys),
        resolve: jest
            .fn()
            .mockResolvedValue({ secrets: { clientId: OWN_CLIENT_ID } }),
    };
    const profile = { ok: profileOk, id: '7', isAdmin };
    const bx = { getProfile: jest.fn().mockResolvedValue(profile) };
    const authServer = { findTokenOwner: jest.fn().mockResolvedValue(owner) };
    const renames = { report: jest.fn().mockResolvedValue(undefined) };
    const service = new MarketplaceRequestVerifierService(
        knownPortals as unknown as KnownPortalRepository,
        installs as unknown as MarketplaceInstallRepository,
        appSecrets as unknown as MarketplaceAppSecretsResolver,
        bx as unknown as MarketplaceBxClient,
        authServer as unknown as BitrixAuthServerClient,
        renames as unknown as PortalRenameReporterService,
    );
    return { service, knownPortals, appSecrets, bx, authServer, renames };
}

function expectRefused(verdict: RequestVerdict, reason: RequestRefusalReason) {
    expect(verdict).toMatchObject({ ok: false, reason });
}

describe('MarketplaceRequestVerifierService (можно ли верить запросу)', () => {
    describe('обычное открытие: портал известен, ключ приложения тот же', () => {
        it('живой токен — принято, сервер авторизации не нужен', async () => {
            const { service, bx, authServer } = setup();

            const verdict = await service.verify(OPEN);

            expect(verdict).toMatchObject({
                ok: true,
                request: OPEN,
                profile: { id: '7', isAdmin: false },
            });
            expect(bx.getProfile).toHaveBeenCalledWith(HOST, 'at');
            expect(authServer.findTokenOwner).not.toHaveBeenCalled();
        });

        it('Битрикс не подтвердил токен — отказ', async () => {
            const { service } = setup({ profileOk: false });
            expectRefused(await service.verify(OPEN), 'rest_verify_failed');
        });
    });

    it.each(['domain', 'member_id', 'access_token'] as const)(
        'в запросе нет %s — отказ, даже портал не ищем',
        async field => {
            const { service, knownPortals } = setup();
            expectRefused(
                await service.verify({ ...OPEN, [field]: undefined }),
                'no_context',
            );
            expect(knownPortals.find).not.toHaveBeenCalled();
        },
    );

    describe('адрес: проверка токена уходит только на доверенный', () => {
        it('у портала сохранён другой адрес — отказ и сообщение о переименовании', async () => {
            const { service, bx, renames } = setup();
            const moved = { ...OPEN, domain: 'other.bitrix24.ru' };

            expectRefused(await service.verify(moved), 'domain_changed');

            expect(renames.report).toHaveBeenCalledWith(KNOWN, moved);
            expect(bx.getProfile).not.toHaveBeenCalled();
        });

        it('сохранённый адрес записан ссылкой — это тот же портал', async () => {
            const { service } = setup({
                known: { ...KNOWN, domain: `https://${HOST}/` },
            });
            await expect(service.verify(OPEN)).resolves.toMatchObject({
                ok: true,
            });
        });

        it('по этому адресу у нас другой портал — отказ', async () => {
            const { service, bx } = setup({
                known: { ...KNOWN, memberId: 'member-9' },
            });
            expectRefused(await service.verify(OPEN), 'portal_mismatch');
            expect(bx.getProfile).not.toHaveBeenCalled();
        });

        it('незнакомый портал не в облаке Битрикс24 — отказ', async () => {
            const { service, bx, authServer } = setup({ known: null });
            expectRefused(
                await service.verify({ ...OPEN, domain: 'crm.company.ru' }),
                'unknown_domain',
            );
            expect(bx.getProfile).not.toHaveBeenCalled();
            expect(authServer.findTokenOwner).not.toHaveBeenCalled();
        });
    });

    describe('новое подключение: чей токен, говорит сервер авторизации', () => {
        it('незнакомый портал из облака, владелец сошёлся — принято', async () => {
            const { service, authServer } = setup({ known: null });
            await expect(service.verify(OPEN)).resolves.toMatchObject({
                ok: true,
            });
            expect(authServer.findTokenOwner).toHaveBeenCalledWith('at');
        });

        it('приложение удаляли, открыли снова — тоже новое подключение', async () => {
            const { service, authServer } = setup({
                known: { ...KNOWN, install: null },
            });
            await expect(service.verify(OPEN)).resolves.toMatchObject({
                ok: true,
            });
            expect(authServer.findTokenOwner).toHaveBeenCalledTimes(1);
        });

        it('номер портала ещё не сохранён — ключа приложения мало, сверяем владельца', async () => {
            const { service } = setup({
                known: { ...KNOWN, memberId: null },
                owner: ownerOf(HOST, 'member-9'),
            });
            expectRefused(await service.verify(OPEN), 'portal_mismatch');
        });

        it('номер портала ещё не сохранён, владелец тот же — сотрудник проходит без администратора', async () => {
            const { service, authServer } = setup({
                known: { ...KNOWN, memberId: null },
            });
            await expect(service.verify(OPEN)).resolves.toMatchObject({
                ok: true,
            });
            expect(authServer.findTokenOwner).toHaveBeenCalledTimes(1);
        });

        it.each<[string, TokenOwnerResult, RequestRefusalReason]>([
            [
                'токен другого портала',
                ownerOf('other.bitrix24.ru', 'member-1'),
                'portal_mismatch',
            ],
            [
                'другой номер портала',
                ownerOf(HOST, 'member-9'),
                'portal_mismatch',
            ],
            [
                'токен отвергнут',
                { ok: false, unavailable: false },
                'rest_verify_failed',
            ],
            [
                'сервер не ответил',
                { ok: false, unavailable: true },
                'auth_server_unavailable',
            ],
        ])('%s — отказ', async (_, owner, reason) => {
            const { service } = setup({ known: null, owner, isAdmin: true });
            expectRefused(await service.verify(OPEN), reason);
        });

        it.each([
            ['номер портала', ownerOf(HOST, null)],
            ['адрес', ownerOf(null, 'member-1')],
        ])(
            'сервер не назвал %s — подключить может только администратор',
            async (_, owner) => {
                const byStaff = setup({ known: null, owner });
                expectRefused(
                    await byStaff.service.verify(OPEN),
                    'admin_required',
                );

                const byAdmin = setup({ known: null, owner, isAdmin: true });
                await expect(
                    byAdmin.service.verify(OPEN),
                ).resolves.toMatchObject({ ok: true });
            },
        );
    });

    describe('ключ приложения сменился: его поставили заново', () => {
        it.each([
            ['другой', 'old-token'],
            ['не сохранён', null],
        ])(
            'ключ %s, открывает администратор — принято после сверки владельца',
            async (_, savedAppToken) => {
                const { service, authServer } = setup({
                    savedAppToken,
                    isAdmin: true,
                });
                await expect(service.verify(OPEN)).resolves.toMatchObject({
                    ok: true,
                });
                expect(authServer.findTokenOwner).toHaveBeenCalledTimes(1);
            },
        );

        it('открывает сотрудник — действующее подключение он не заменит', async () => {
            const { service, authServer } = setup({
                savedAppToken: 'old-token',
            });
            expectRefused(await service.verify(OPEN), 'admin_required');
            expect(authServer.findTokenOwner).not.toHaveBeenCalled();
        });

        it('ключ не прислали — за совпадение не считается', async () => {
            const { service } = setup({ savedAppToken: null });
            expectRefused(
                await service.verify({ ...OPEN, application_token: undefined }),
                'admin_required',
            );
        });
    });

    /*
     * april-dev 28.12.2026: рядом с новым локальным приложением остался
     * черновик из Маркета с тем же обработчиком. Его открытие записывало
     * токен, который ключами локального приложения уже не обновить.
     */
    describe('на портале два приложения April', () => {
        it('открыли из Маркета, а ключи внесены своему локальному — отказ', async () => {
            const { service, appSecrets, bx } = setup({ isAdmin: true });

            expectRefused(
                await service.verify({ ...OPEN, app_status: 'S' }),
                'another_app',
            );

            expect(appSecrets.hasLocalKeys).toHaveBeenCalledWith({
                memberId: 'member-1',
                domain: HOST,
            });
            expect(bx.getProfile).not.toHaveBeenCalled();
        });

        it('токен выдан не тому приложению, чьи ключи внесены, — отказ и администратору', async () => {
            const { service } = setup({
                savedAppToken: 'old-token',
                isAdmin: true,
                owner: ownerOf(HOST, 'member-1', 'local.stranger'),
            });
            expectRefused(await service.verify(OPEN), 'another_app');
        });

        it('токен выдан приложению с внесёнными ключами — принято', async () => {
            const { service } = setup({
                known: { ...KNOWN, install: null },
                owner: ownerOf(HOST, 'member-1', OWN_CLIENT_ID),
            });
            await expect(service.verify(OPEN)).resolves.toMatchObject({
                ok: true,
            });
        });

        it('ключи ещё не внесены — приложение сверять не с чем, принято', async () => {
            const { service, appSecrets } = setup({
                known: null,
                hasLocalKeys: false,
                owner: ownerOf(HOST, 'member-1', 'local.any'),
            });
            await expect(service.verify(OPEN)).resolves.toMatchObject({
                ok: true,
            });
            expect(appSecrets.resolve).not.toHaveBeenCalled();
        });

        it('из Маркета на портале без своих ключей — принято', async () => {
            const { service } = setup({ hasLocalKeys: false });
            await expect(
                service.verify({ ...OPEN, app_status: 'F' }),
            ).resolves.toMatchObject({ ok: true });
        });

        it('вид приложения не прислали — ключи не смотрим', async () => {
            const { service, appSecrets } = setup();
            await expect(
                service.verify({ ...OPEN, app_status: undefined }),
            ).resolves.toMatchObject({ ok: true });
            expect(appSecrets.hasLocalKeys).not.toHaveBeenCalled();
        });
    });

    it('у каждого отказа есть текст для человека', async () => {
        const { service } = setup({ profileOk: false });
        const verdict = await service.verify(OPEN);
        expect(verdict.ok ? '' : verdict.message).toMatch(/Битрикс24/);
    });
});
