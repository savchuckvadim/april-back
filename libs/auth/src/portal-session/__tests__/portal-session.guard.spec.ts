import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Role } from '../../types/role.enum';
import {
    CLIENT,
    makeContext,
    makeGuard,
    OWN_BODY,
} from './fixtures/portal-session-guard.fixture';

describe('PortalSessionGuard', () => {
    it('off — пропускает всё, токен даже не проверяется', async () => {
        const { guard, verify } = makeGuard('off');
        const { ctx } = makeContext({ body: OWN_BODY });

        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(verify).not.toHaveBeenCalled();
    });

    describe('enforce', () => {
        it('нет Bearer → 401', async () => {
            const { guard } = makeGuard('enforce');
            const { ctx } = makeContext({ body: OWN_BODY });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                UnauthorizedException,
            );
        });

        it('невалидный токен → 401', async () => {
            const { guard } = makeGuard('enforce', {
                verify: () => {
                    throw new Error('jwt expired');
                },
            });
            const { ctx } = makeContext({
                authorization: 'Bearer stale',
                body: OWN_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                UnauthorizedException,
            );
        });

        it('токен не portal-context (role SUPER_USER) → 403', async () => {
            const { guard } = makeGuard('enforce', {
                verify: () => ({
                    sub: 'su',
                    login: 'su',
                    role: Role.SUPER_USER,
                }),
            });
            const { ctx } = makeContext({
                authorization: 'Bearer su',
                body: OWN_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('домен тела не совпадает с доменом сессии → 403', async () => {
            const { guard } = makeGuard('enforce');
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, domain: 'other.bitrix24.ru' },
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('в токене нет домена, а в теле есть → 403 (сессия не привязана к порталу)', async () => {
            const { guard } = makeGuard('enforce', {
                verify: () => ({ ...CLIENT, domain: undefined }),
            });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: OWN_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('requesterUserId тела не совпадает с пользователем сессии → 403', async () => {
            const { guard } = makeGuard('enforce');
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, requesterUserId: '99' },
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('свой домен (без учёта регистра) и свой id (даже числом) → пропуск, user в request', async () => {
            const { guard } = makeGuard('enforce');
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: { domain: 'APRIL.bitrix24.ru', requesterUserId: 447 },
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(request.user?.bitrixUserId).toBe('447');
        });

        it('тело без domain/requesterUserId → достаточно валидной сессии', async () => {
            const { guard } = makeGuard('enforce');
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { kind: 'digest' },
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
        });
    });

    describe('ручка «проверять всегда» (enforce: true)', () => {
        it.each(['off', 'report'] as const)(
            'режим %s — без токена всё равно 401',
            async mode => {
                const { guard } = makeGuard(mode, { enforced: true });
                const { ctx } = makeContext({ body: OWN_BODY });

                await expect(guard.canActivate(ctx)).rejects.toThrow(
                    UnauthorizedException,
                );
            },
        );

        it('чужой домен в режиме off → 403', async () => {
            const { guard } = makeGuard('off', { enforced: true });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, domain: 'other.bitrix24.ru' },
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('своя сессия — пропуск и user в request', async () => {
            const { guard } = makeGuard('off', { enforced: true });
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: OWN_BODY,
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(request.user?.bitrixUserId).toBe('447');
        });
    });

    describe('report', () => {
        it('нет токена → пропускает (нарушение только в лог)', async () => {
            const { guard } = makeGuard('report');
            const { ctx } = makeContext({ body: OWN_BODY });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
        });

        it('чужой пользователь → пропускает, user в request не кладёт', async () => {
            const { guard } = makeGuard('report');
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, requesterUserId: '99' },
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(request.user).toBeUndefined();
        });

        it('свой токен → user в request, как в enforce', async () => {
            const { guard } = makeGuard('report');
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: OWN_BODY,
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(request.user?.domain).toBe('april.bitrix24.ru');
        });
    });
});
