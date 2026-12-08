import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GrafanaAlertTokenGuard } from '../grafana-alert-token.guard';

const makeGuard = (token: string | undefined) =>
    new GrafanaAlertTokenGuard({
        get: () => token,
    } as unknown as ConfigService);

const ctx = (authorization?: string): ExecutionContext =>
    ({
        switchToHttp: () => ({
            getRequest: () => ({ headers: { authorization } }),
        }),
    }) as unknown as ExecutionContext;

describe('GrafanaAlertTokenGuard', () => {
    it('пускает с верным секретом', () => {
        expect(makeGuard('s3cret').canActivate(ctx('Bearer s3cret'))).toBe(
            true,
        );
    });

    it.each([
        ['неверный секрет', 'Bearer wrong'],
        ['секрет другой длины', 'Bearer s3cret-longer'],
        ['без схемы Bearer', 's3cret'],
        ['без заголовка', undefined],
    ])('не пускает: %s', (_case, header) => {
        expect(() => makeGuard('s3cret').canActivate(ctx(header))).toThrow(
            UnauthorizedException,
        );
    });

    it('секрет не задан — ручка закрыта даже для «Bearer »', () => {
        expect(() => makeGuard(undefined).canActivate(ctx('Bearer '))).toThrow(
            UnauthorizedException,
        );
        expect(() => makeGuard('').canActivate(ctx('Bearer '))).toThrow(
            UnauthorizedException,
        );
    });
});
