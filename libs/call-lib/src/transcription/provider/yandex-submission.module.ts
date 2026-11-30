import { Module } from '@nestjs/common';
import { RedisModule } from '@lib/core/redis/redis.module';
import { YandexSubmissionStatsRepository } from '../repository/yandex-submission-stats.repository';
import { PortalStubGuard } from './portal-stub-guard.service';
import { YandexSubmissionGuard } from './yandex-submission-guard.service';

/**
 * Страж платных отправок в Яндекс и счётчик отправок по порталу и дню
 * (всё в Redis) и страж записей-заглушек портала (счётчик заглушек по
 * звонку). Подключают оба пути распознавания (роутер call-report и старый
 * POST /transcription), страница расхода (чтение счётчика) и сканер звонков
 * (страж заглушек).
 */
@Module({
    imports: [RedisModule],
    providers: [
        YandexSubmissionStatsRepository,
        YandexSubmissionGuard,
        PortalStubGuard,
    ],
    exports: [
        YandexSubmissionStatsRepository,
        YandexSubmissionGuard,
        PortalStubGuard,
    ],
})
export class YandexSubmissionModule {}
