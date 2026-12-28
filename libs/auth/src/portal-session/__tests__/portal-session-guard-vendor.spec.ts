import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { type AuthJwtPayload } from '../../types/auth-user.interface';
import { Role } from '../../types/role.enum';
import {
    CLIENT,
    makeContext,
    makeGuard,
    OWN_BODY,
} from './fixtures/portal-session-guard.fixture';

/**
 * Ручка, которой пользуются и сотрудники портала, и админка вендора
 * (`@PortalSessionProtected({ vendor: true })`).
 */
const VENDOR: AuthJwtPayload = {
    sub: 'admin',
    login: 'admin',
    role: Role.SUPER_USER,
};

describe('PortalSessionGuard: вход админки', () => {
    it('помеченная ручка принимает суперпользователя, портал тела не сверяется', async () => {
        const { guard } = makeGuard('enforce', {
            vendor: true,
            verify: () => VENDOR,
        });
        const { ctx, request } = makeContext({
            authorization: 'Bearer admin',
            body: { domain: 'other.bitrix24.ru', requesterUserId: '1' },
        });

        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(request.user).toEqual(VENDOR);
    });

    it('без пометки суперпользователь получает 403', async () => {
        const { guard } = makeGuard('enforce', { verify: () => VENDOR });
        const { ctx } = makeContext({
            authorization: 'Bearer admin',
            body: OWN_BODY,
        });

        await expect(guard.canActivate(ctx)).rejects.toThrow(
            ForbiddenException,
        );
    });

    it('сервисный токен на помеченной ручке не проходит', async () => {
        const { guard } = makeGuard('enforce', {
            vendor: true,
            verify: () => ({ ...VENDOR, role: Role.SERVICE }),
        });
        const { ctx } = makeContext({ authorization: 'Bearer service' });

        await expect(guard.canActivate(ctx)).rejects.toThrow(
            ForbiddenException,
        );
    });

    it('сотрудник портала проверяется как раньше: свой портал проходит, чужой нет', async () => {
        const { guard } = makeGuard('enforce', {
            vendor: true,
            verify: () => CLIENT,
        });
        const own = makeContext({
            authorization: 'Bearer client',
            body: OWN_BODY,
        });
        const foreign = makeContext({
            authorization: 'Bearer client',
            body: { domain: 'other.bitrix24.ru' },
        });

        await expect(guard.canActivate(own.ctx)).resolves.toBe(true);
        await expect(guard.canActivate(foreign.ctx)).rejects.toThrow(
            ForbiddenException,
        );
    });

    it('без токена помеченная ручка закрыта', async () => {
        const { guard } = makeGuard('enforce', { vendor: true });
        const { ctx } = makeContext({});

        await expect(guard.canActivate(ctx)).rejects.toThrow(
            UnauthorizedException,
        );
    });
});
