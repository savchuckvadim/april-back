import { Module } from '@nestjs/common';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { PortalViewReader } from './portal-view.reader';

/**
 * Только читатель «Вида отчёта» (`PortalViewReader`), без контроллера
 * страницы настроек: срезам AI-аналитики (список «Разборы звонков» —
 * основные бейджи и вид разбора, страница звонка — вид разбора) нужен
 * один читатель, а не ручки `kpi-report/portal-view` в своём графе
 * (ai/rules/app-api-surface.md). Один модуль — одно объявление провайдера
 * на всю фичу.
 */
@Module({
    imports: [PortalAppSettingsModule],
    providers: [PortalViewReader],
    exports: [PortalViewReader],
})
export class PortalViewReaderModule {}
