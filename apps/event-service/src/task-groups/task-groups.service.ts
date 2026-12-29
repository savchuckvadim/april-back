import { Injectable } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { resolveSignalGroupIds } from '../service-signals/lib/signal-settings.util';
import { TaskGroupsDto } from './dto/task-groups.dto';

/** Рабочие группы, в которых лежат задачи отдела сервиса. */
@Injectable()
export class TaskGroupsService {
    constructor(
        private readonly pbxService: PBXService,
        private readonly appSettings: PortalAppSettingsService,
    ) {}

    async find(domain: string): Promise<TaskGroupsDto> {
        const { PortalModel: portal } = await this.pbxService.init(domain);
        const { signalsTaskGroupIds } = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.eventService,
        );
        return {
            calls: portal.getCallingGroupByCode('service')?.bitrixId ?? null,
            signals: resolveSignalGroupIds(signalsTaskGroupIds, portal),
        };
    }
}
