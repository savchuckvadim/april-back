import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { KonstructorInvoiceService } from '@app/konstructor/modules/konstructor-invoice';
import { OnecPortalResolverService } from '../services/onec-portal-resolver.service';
import { OnecPortal } from '../type/onec-payment.type';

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
    constructor(
        private readonly portals: OnecPortalResolverService,
        private readonly invoices: KonstructorInvoiceService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<OnecRequest>();
        const token = readBearerToken(request.headers.authorization);
        if (!token) {
            throw new UnauthorizedException(
                'Нужен ключ обмена 1С: заголовок Authorization: Bearer <ключ>',
            );
        }
        const portal = await this.portals.resolve(token);
        if (!portal) {
            throw new UnauthorizedException('Неверный ключ обмена 1С');
        }
        if (!(await this.invoices.isEnabled(portal.domain))) {
            throw new ForbiddenException(
                'На портале не включены «Счета и оплаты из 1С»: настройка конструктора в админке',
            );
        }
        request.onecPortal = portal;
        return true;
    }
}
