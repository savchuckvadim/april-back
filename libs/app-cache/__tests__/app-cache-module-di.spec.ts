import 'reflect-metadata';
import { Global, Module } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AuthModule, AuthTokenService } from '@lib/auth';
import { PrismaService } from '@/core/prisma';
import { RedisService } from '@/core/redis/redis.service';
import { AppCacheModule } from '../app-cache.module';
import { AppCacheController } from '../controllers/app-cache.controller';
import { AppCacheAccessGuard } from '../access/app-cache-access.guard';
import { APP_CACHE_FRAME_ACCESS_KEY } from '../access/app-cache-access.const';

/**
 * AppCacheModule поднимают konstructor и kpi-report-sales. Guard ручек
 * создаётся в модуле контроллера, поэтому модуль обязан сам дать ему
 * зависимости (проверку токенов) — какие бы модули ни были в приложении.
 * Здесь модуль собирается настоящим Nest без приложения: снаружи только
 * PrismaService (в приложениях он @Global) и Redis-клиент.
 */
@Global()
@Module({
    providers: [{ provide: PrismaService, useValue: {} }],
    exports: [PrismaService],
})
class PrismaStubModule {}

const routeMeta = (method: string, key: string): unknown => {
    const handler: unknown = Object.getOwnPropertyDescriptor(
        AppCacheController.prototype,
        method,
    )?.value;
    return Reflect.getMetadata(key, handler as object);
};

describe('AppCacheModule: DI guard’а ручек', () => {
    it('собирается без глобальных модулей авторизации приложения', async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [PrismaStubModule, AppCacheModule],
        })
            .overrideProvider(RedisService)
            .useValue({})
            .compile();

        const guard = moduleRef.get(AppCacheAccessGuard, { strict: false });
        expect(guard).toBeInstanceOf(AppCacheAccessGuard);
        expect(
            moduleRef.get(AuthTokenService, { strict: false }),
        ).toBeDefined();
        await moduleRef.close();
    });

    it('импортирует проверку токенов без глобальных гардов (forIssuer)', () => {
        const imports = (Reflect.getMetadata('imports', AppCacheModule) ??
            []) as unknown[];
        const issuer = imports.find(
            (item): item is { module: unknown; providers?: unknown[] } =>
                typeof item === 'object' &&
                item !== null &&
                (item as { module?: unknown }).module === AuthModule,
        );
        expect(issuer).toBeDefined();
        const providers: unknown[] = issuer?.providers ?? [];
        // forRoot добавил бы APP_GUARD и закрыл бы все ручки приложения
        expect(
            providers.some(
                provider =>
                    typeof provider === 'object' &&
                    provider !== null &&
                    'provide' in provider &&
                    provider.provide === APP_GUARD,
            ),
        ).toBe(false);
    });

    it('guard стоит на всём контроллере, фрейму помечены только entry/set/delete', () => {
        const guards = (Reflect.getMetadata(
            GUARDS_METADATA,
            AppCacheController,
        ) ?? []) as unknown[];
        expect(guards).toContain(AppCacheAccessGuard);

        const frame = [
            'list',
            'entry',
            'set',
            'delete',
            'reset',
            'purgeExpired',
        ].filter(
            method => routeMeta(method, APP_CACHE_FRAME_ACCESS_KEY) === true,
        );
        expect(frame).toEqual(['entry', 'set', 'delete']);
    });
});
