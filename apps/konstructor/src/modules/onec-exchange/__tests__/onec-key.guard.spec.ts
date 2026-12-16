import 'reflect-metadata';
import {
    ExecutionContext,
    ForbiddenException,
    UnauthorizedException,
} from '@nestjs/common';
import type { KonstructorInvoiceService } from '@app/konstructor/modules/konstructor-invoice';
import {
    OnecKeyGuard,
    OnecRequest,
    readBearerToken,
} from '../guards/onec-key.guard';
import { OnecPortalResolverService } from '../services/onec-portal-resolver.service';

const contextOf = (request: OnecRequest): ExecutionContext =>
    ({
        switchToHttp: () => ({ getRequest: () => request }),
    }) as unknown as ExecutionContext;

const requestWith = (authorization?: string): OnecRequest =>
    ({ headers: authorization ? { authorization } : {} }) as OnecRequest;

describe('readBearerToken', () => {
    it('ключ из заголовка Bearer', () => {
        expect(readBearerToken('Bearer abc123')).toBe('abc123');
        expect(readBearerToken('bearer   abc123  ')).toBe('abc123');
    });

    it('пустой Bearer (модуль 1С без ключа) — ключа нет', () => {
        expect(readBearerToken('Bearer ')).toBe('');
        expect(readBearerToken(undefined)).toBe('');
        expect(readBearerToken('Basic abc')).toBe('');
    });
});

describe('OnecKeyGuard', () => {
    const portal = { portalId: 1, domain: 'gsr.bitrix24.ru' };
    let resolve: jest.Mock;
    let isOnecEnabled: jest.Mock;
    let guard: OnecKeyGuard;

    beforeEach(() => {
        resolve = jest.fn();
        isOnecEnabled = jest.fn();
        guard = new OnecKeyGuard(
            { resolve } as unknown as OnecPortalResolverService,
            { isOnecEnabled } as unknown as KonstructorInvoiceService,
        );
    });

    it('верный ключ включённого портала — портал приложен к запросу', async () => {
        resolve.mockResolvedValue(portal);
        isOnecEnabled.mockResolvedValue(true);
        const request = requestWith('Bearer key-1');

        await expect(guard.canActivate(contextOf(request))).resolves.toBe(true);
        expect(request.onecPortal).toEqual(portal);
    });

    it('нет ключа — 401', async () => {
        await expect(
            guard.canActivate(contextOf(requestWith())),
        ).rejects.toBeInstanceOf(UnauthorizedException);
        expect(resolve).not.toHaveBeenCalled();
    });

    it('ключ ни к одному порталу не подходит — 401', async () => {
        resolve.mockResolvedValue(null);

        await expect(
            guard.canActivate(contextOf(requestWith('Bearer wrong'))),
        ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('на портале выключены «Счета и оплаты из 1С» — 403', async () => {
        resolve.mockResolvedValue(portal);
        isOnecEnabled.mockResolvedValue(false);

        await expect(
            guard.canActivate(contextOf(requestWith('Bearer key-1'))),
        ).rejects.toBeInstanceOf(ForbiddenException);
    });
});
