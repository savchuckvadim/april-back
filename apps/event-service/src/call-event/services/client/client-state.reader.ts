import { BitrixService, IBXCompany } from '@/modules/bitrix';
import {
    EBXTaskStatus,
    IBXTask,
} from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import { taskCrmBinding } from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import { readStrictBatch } from '../../../shared/batch/strict-batch';
import { CallEventContext } from '../../lib/call-event.context';
import { OpenTask, toOpenTasks } from '../../lib/open-tasks.util';

/** Компания события и её открытые задачи. */
export interface ClientState {
    company: IBXCompany;
    /** По возрастанию срока: первая — следующий звонок. */
    tasks: OpenTask[];
}

/**
 * Читает компанию и открытые задачи. Только после записи отчёта: иначе
 * «следующим звонком» станет задача, которую этот отчёт закрыл.
 */
export class ClientStateReader {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly ctx: CallEventContext,
    ) {}

    async load(): Promise<ClientState> {
        const { companyId, receivedAt } = this.ctx;
        this.bitrix.batch.company.get('company', companyId);
        this.bitrix.batch.task.getList(
            'tasks',
            {
                UF_CRM_TASK: [taskCrmBinding('COMPANY', companyId)],
                '<=STATUS': EBXTaskStatus.IN_PROGRESS,
            },
            ['ID', 'TITLE', 'DEADLINE'],
            { deadline: 'asc' },
        );
        const answers = await readStrictBatch(this.bitrix);
        const { tasks } = answers.get('tasks') as { tasks?: IBXTask[] };
        return {
            company: answers.get('company') as IBXCompany,
            tasks: toOpenTasks(tasks ?? [], receivedAt.getPortalTimezone()),
        };
    }
}
