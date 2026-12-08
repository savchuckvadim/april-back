import { timingSafeEqual } from 'node:crypto';
import {
    CanActivate,
    ExecutionContext,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { GRAFANA_ALERT_WEBHOOK_TOKEN_ENV } from './grafana-alert.const';

const BEARER_PREFIX = 'Bearer ';

const sameSecret = (given: string, expected: string): boolean => {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Пускает вебхук Grafana только с общим секретом в заголовке
 * `Authorization: Bearer <GRAFANA_ALERT_WEBHOOK_TOKEN>`. Секрет не задан —
 * ручка закрыта целиком: открытая ручка отправки в Telegram = спам в чат тревог.
 */
@Injectable()
export class GrafanaAlertTokenGuard implements CanActivate {
    constructor(private readonly config: ConfigService) {}

    canActivate(context: ExecutionContext): boolean {
        const expected = this.config.get<string>(
            GRAFANA_ALERT_WEBHOOK_TOKEN_ENV,
        );
        const header = context.switchToHttp().getRequest<Request>()
            .headers.authorization;
        if (
            !expected ||
            !header?.startsWith(BEARER_PREFIX) ||
            !sameSecret(header.slice(BEARER_PREFIX.length), expected)
        ) {
            throw new UnauthorizedException();
        }
        return true;
    }
}
