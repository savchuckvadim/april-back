import {
    createParamDecorator,
    ExecutionContext,
    UnauthorizedException,
} from '@nestjs/common';
import { OnecPortal } from '../type/onec-payment.type';
import { OnecRequest } from './onec-key.guard';

/** Портал 1С, найденный `OnecKeyGuard` по ключу обмена. */
export const CurrentOnecPortal = createParamDecorator(
    (_data: unknown, context: ExecutionContext): OnecPortal => {
        const request = context.switchToHttp().getRequest<OnecRequest>();
        if (!request.onecPortal) {
            // ручка без OnecKeyGuard: ошибка разработчика, наружу — 401
            throw new UnauthorizedException('Нужен ключ обмена 1С');
        }
        return request.onecPortal;
    },
);
