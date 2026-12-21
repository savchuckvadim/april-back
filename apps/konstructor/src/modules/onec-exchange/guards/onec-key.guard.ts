import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
    Logger,
    UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { KonstructorInvoiceService } from '@app/konstructor/modules/konstructor-invoice';
import { OnecPortalResolverService } from '../services/onec-portal-resolver.service';
import { OnecPortal } from '../type/onec-payment.type';
import { onecTelegram } from '../lib/onec-trace';

/** Запрос, к которому guard приложил портал 1С. */
export interface OnecRequest extends Request {
    onecPortal?: OnecPortal;
}

/** Ключ из `Authorization: Bearer <ключ>` (так шлёт модуль 1С). */
export const readBearerToken = (header: string | undefined): string => {
    const match = /^Bearer\s+(.+)$/i.exec((header ?? '').trim());
    return match ? match[1].trim() : '';
};

/**
 * Ручки обмена с 1С: отдельный ключ портала (`onecKey`, ключи портала в
 * админке) в `Authorization: Bearer`. По ключу находится портал, он же
 * прикладывается к запросу (`request.onecPortal`). Приём оплат включается
 * на портале настройкой «Счета и оплаты из 1С»: выключено — 403.
 */
@Injectable()
export class OnecKeyGuard implements CanActivate {
    private readonly logger = new Logger('1С: обмен');

    constructor(
        private readonly portals: OnecPortalResolverService,
        private readonly invoices: KonstructorInvoiceService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<OnecRequest>();
        const token = readBearerToken(request.headers.authorization);
        const head = `${request.method} ${request.originalUrl ?? request.url} с ${request.ip ?? '?'}`;
        if (!token) {
            this.reject(null, head, '401: нет заголовка Authorization: Bearer');
            throw new UnauthorizedException(
                'Нужен ключ обмена 1С: заголовок Authorization: Bearer <ключ>',
            );
        }
        const portal = await this.portals.resolve(token);
        if (!portal) {
            // сам ключ в лог не пишем
            this.reject(
                null,
                head,
                `401: ключ не подошёл ни к одному порталу (длина ${token.length})`,
            );
            throw new UnauthorizedException('Неверный ключ обмена 1С');
        }
        if (!(await this.invoices.isOnecEnabled(portal.domain))) {
            this.reject(
                portal.domain,
                head,
                '403: на портале выключены «Счета и оплаты из 1С»',
            );
            throw new ForbiddenException(
                'На портале не включены «Счета и оплаты из 1С»: настройка конструктора в админке',
            );
        }
        request.onecPortal = portal;
        return true;
    }

    /** Отказ 1С — в Telegram: запрос до ручки не дошёл, перехватчик его не увидит. */
    private reject(domain: string | null, head: string, reason: string): void {
        this.logger.warn(
            `${domain ?? '?'}: 1С → ${head} → ${reason}`,
            onecTelegram(domain),
        );
    }
}
