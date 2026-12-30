import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TaskGroupsDto, TaskGroupsQueryDto } from './dto/task-groups.dto';
import { TaskGroupsService } from './task-groups.service';

@ApiTags('Event Service Task Groups')
@Controller('event-service/task-groups')
export class TaskGroupsController {
    constructor(private readonly service: TaskGroupsService) {}

    @ApiOperation({
        summary: 'Группы задач отдела сервиса на портале',
        description:
            'В каких рабочих группах форма отдела сервиса ищет задачи: ' +
            'звонки и сервисные сигналы. Группы сигналов выбирают в админке, ' +
            'их может быть несколько.',
    })
    @ApiOkResponse({
        description: 'Номера групп на портале.',
        type: TaskGroupsDto,
    })
    @Get()
    find(@Query() { domain }: TaskGroupsQueryDto): Promise<TaskGroupsDto> {
        return this.service.find(domain);
    }
}
