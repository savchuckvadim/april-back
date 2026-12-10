import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { ReportModule } from '../report';
import { PlansController } from './plans.controller';
import { PlansConfigService } from './services/plans-config.service';

/**
 * Планы руководителя (целевые показатели сотрудников).
 *
 * В providers только инфраструктура без bitrix-состояния (конфиг —
 * prisma). Доменные сервисы (user-поля, targets) создаются per-request
 * через `new` (CLAUDE.md про race condition с this.bitrix). ReportModule —
 * ради ReportViewSettingsReader: часть показателей видна порталу только
 * при настройке вида отчёта.
 */
@Module({
    imports: [PBXModule, ReportModule],
    controllers: [PlansController],
    providers: [PlansConfigService],
})
export class PlansModule {}
