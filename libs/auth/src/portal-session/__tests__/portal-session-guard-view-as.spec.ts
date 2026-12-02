import {
    ForbiddenException,
    Logger,
    UnauthorizedException,
} from '@nestjs/common';
import {
    CLIENT,
    DOMAIN,
    makeContext,
    makeGuard,
    makeRawViewAs,
    makeViewAs,
    OWN_BODY,
    VIEW_AS_BODY,
} from './fixtures/portal-session-guard.fixture';

/**
 * «Смотреть как…»: суперпользователь вендора шлёт requesterUserId
 * просматриваемого сотрудника, ключ сессии — его собственный. Чужой
 * requesterUserId допустим, только если порт приложения подтвердил
 * владельца ключа; ключ, роль и домен проверяются как раньше.
 */
describe('PortalSessionGuard: «Смотреть как…»', () => {
    let log: jest.SpyInstance;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('requesterUserId совпадает — проходит без вызова порта', async () => {
        const viewAs = makeViewAs(true);
        const { guard } = makeGuard('enforce', { viewAs });
        const { ctx, request } = makeContext({
            authorization: 'Bearer t',
            body: OWN_BODY,
        });

        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(viewAs.canViewAs).not.toHaveBeenCalled();
        expect(request.user?.bitrixUserId).toBe('447');
        expect(request.portalSessionViewAs).toBeUndefined();
    });

    describe('порт подтвердил владельца ключа', () => {
        it.each([
            ['enforce', false],
            ['report', false],
            ['off', true],
        ] as const)(
            'режим %s (пометка enforce: %s) — проходит, в request.user владелец ключа',
            async (mode, enforced) => {
                const viewAs = makeViewAs(true);
                const { guard } = makeGuard(mode, { viewAs, enforced });
                const { ctx, request } = makeContext({
                    authorization: 'Bearer t',
                    body: VIEW_AS_BODY,
                });

                await expect(guard.canActivate(ctx)).resolves.toBe(true);
                expect(viewAs.canViewAs).toHaveBeenCalledWith(DOMAIN, '447');
                expect(request.user).toEqual(CLIENT);
                expect(request.portalSessionViewAs).toEqual({
                    domain: DOMAIN,
                    actorUserId: '447',
                    viewedUserId: '99',
                });
                expect(log).toHaveBeenCalledWith(
                    'portal-session: суперпользователь 447 смотрит как 99 — ' +
                        'POST /api/ai-analytics/settings/save',
                );
            },
        );

        it('report — пропуск суперпользователя нарушением не считается', async () => {
            const { guard } = makeGuard('report', {
                viewAs: makeViewAs(true),
            });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await guard.canActivate(ctx);
            expect(warn).not.toHaveBeenCalled();
        });

        it('id числом в теле — сверка та же', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', { viewAs });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, requesterUserId: 99 },
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(viewAs.canViewAs).toHaveBeenCalledTimes(1);
        });
    });

    describe('порт не подтвердил', () => {
        it('enforce — 403, user в request не кладётся', async () => {
            const { guard } = makeGuard('enforce', {
                viewAs: makeViewAs(false),
            });
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            expect(request.user).toBeUndefined();
            expect(log).not.toHaveBeenCalled();
        });

        it('report — пропускает с предупреждением requester_mismatch', async () => {
            const { guard } = makeGuard('report', {
                viewAs: makeViewAs(false),
            });
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(request.user).toBeUndefined();
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('(report): requester_mismatch'),
            );
        });

        it('порт упал — отказ в безопасную сторону и предупреждение', async () => {
            const { guard } = makeGuard('enforce', {
                viewAs: makeViewAs(new Error('redis down')),
            });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('redis down'),
            );
        });

        it.each([
            ['undefined', undefined],
            ["строка 'true'", 'true'],
            ['число 1', 1],
            ['объект {}', {}],
        ])(
            'порт ответил не true (%s) — отказ, факта режима нет',
            async (_label, answer) => {
                const { port, canViewAs } = makeRawViewAs(() =>
                    Promise.resolve(answer),
                );
                const { guard } = makeGuard('enforce', { viewAs: port });
                const { ctx, request } = makeContext({
                    authorization: 'Bearer t',
                    body: VIEW_AS_BODY,
                });

                await expect(guard.canActivate(ctx)).rejects.toThrow(
                    ForbiddenException,
                );
                expect(canViewAs).toHaveBeenCalledTimes(1);
                expect(request.portalSessionViewAs).toBeUndefined();
                expect(log).not.toHaveBeenCalled();
            },
        );

        it('порт бросил синхронно — отказ и предупреждение', async () => {
            const { port } = makeRawViewAs(() => {
                throw new Error('sync boom');
            });
            const { guard } = makeGuard('enforce', { viewAs: port });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('sync boom'),
            );
        });
    });

    it('порта нет — прежнее строгое сравнение (403)', async () => {
        const { guard } = makeGuard('enforce');
        const { ctx } = makeContext({
            authorization: 'Bearer t',
            body: VIEW_AS_BODY,
        });

        await expect(guard.canActivate(ctx)).rejects.toThrow(
            ForbiddenException,
        );
        expect(log).not.toHaveBeenCalled();
    });

    describe('проверки до порта не ослаблены', () => {
        it('чужой домен при суперпользователе — domain_mismatch, порт не спрашивается', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', { viewAs });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...VIEW_AS_BODY, domain: 'other.bitrix24.ru' },
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                'Домен запроса не совпадает с доменом сессии',
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
        });

        it('без ключа — missing_token (401), порт не спрашивается', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', { viewAs });
            const { ctx } = makeContext({ body: VIEW_AS_BODY });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                UnauthorizedException,
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
        });

        it('в ключе нет пользователя — порт не спрашивается, 403', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', {
                viewAs,
                verify: () => ({ ...CLIENT, bitrixUserId: undefined }),
            });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
        });

        it('режим off без пометки — порт не спрашивается', async () => {
            const viewAs = makeViewAs(true);
            const { guard, verify } = makeGuard('off', { viewAs });
            const { ctx } = makeContext({ body: VIEW_AS_BODY });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(verify).not.toHaveBeenCalled();
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
        });
    });
});
