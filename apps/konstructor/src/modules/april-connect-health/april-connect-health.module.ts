import { Module } from '@nestjs/common';
import { AprilConnectModule } from '@lib/april-connect';
import { AprilConnectHealthScheduler } from './april-connect-health.scheduler';

/**
 * Ежедневная проверка сервера ссылок на оплату (крон
 * konstructor-april-connect-health). Контроллеров нет: ручная проверка —
 * кнопкой в админке (`POST admin/vendor-settings/april-connect/check`).
 * ScheduleModule.forRoot() подключён в app.module.ts конструктора.
 */
@Module({
    imports: [AprilConnectModule],
    providers: [AprilConnectHealthScheduler],
})
export class AprilConnectHealthModule {}
