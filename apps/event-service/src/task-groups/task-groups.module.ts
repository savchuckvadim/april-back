import { Module } from '@nestjs/common';
import { PBXModule } from '@/modules/pbx';
import { PortalAppSettingsModule } from '@lib/portal-lib/store/app-settings';
import { TaskGroupsController } from './task-groups.controller';
import { TaskGroupsService } from './task-groups.service';

/** Группы задач для формы отдела сервиса. */
@Module({
    imports: [PBXModule, PortalAppSettingsModule],
    controllers: [TaskGroupsController],
    providers: [TaskGroupsService],
})
export class TaskGroupsModule {}
