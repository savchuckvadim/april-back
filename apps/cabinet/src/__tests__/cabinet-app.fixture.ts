import { Test, type TestingModule } from '@nestjs/testing';
import { AppLoggerService } from '@lib/logger';
import { PrismaService } from '@lib/core/prisma/prisma.service';
import { RedisService } from '@lib/core/redis/redis.service';
import { AppModule } from '../app.module';

/**
 * Корневой модуль приложения, собранный самим Nest. Подменено только то, что
 * открывает соединения: база, Redis и транспорты логгера.
 */
export const compileCabinetApp = (): Promise<TestingModule> =>
    Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({})
        .overrideProvider(RedisService)
        .useValue({ getClient: () => ({}) })
        .overrideProvider(AppLoggerService)
        .useValue({})
        .compile();
