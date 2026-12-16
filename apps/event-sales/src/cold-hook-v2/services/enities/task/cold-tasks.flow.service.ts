import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { Logger } from '@nestjs/common';
import { SalesBatchGroupBuffer as ColdHookBatchGroupBuffer } from '../../../../shared/batch';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { ColdOwner, ownerKey } from '../cold-owner.type';
import { coldTaskBindings } from './cold-task-bindings';
import { XO_TASK_TITLE_PREFIX } from '../../../lib/xo-task-title';

export interface IColdTaskFlow {
    deadline: BitrixDateTime;
    name: string;
    responsibleId: number;
    owner: ColdOwner;
    /** null — основной нет (стадия «Холодные» не сопоставлена). */
    baseDealId: string | null;
    xoDealId: string;
}
// Общий с распознаванием задач ХО (режим «клиент в работе»): по этому
// префиксу обработчик видит, что обзвон по клиенту уже запланирован.
const EVENT_TYPE_NAME = XO_TASK_TITLE_PREFIX;

export class ColdTaskFlowService {
    private readonly logger = new Logger(ColdTaskFlowService.name);
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    public createNextTask(
        data: IColdTaskFlow,
        buffer: ColdHookBatchGroupBuffer,
    ) {
        const { owner, baseDealId, xoDealId, deadline, responsibleId, name } =
            data;
        const key = ownerKey(owner);
        const addColdTaskKey = `bx_task_add_${key}`;
        const tasksGroupId = this.portal.getSalesTaskGroupId();
        this.logger.log(`Tasks group id: ${tasksGroupId}`);
        const ufCrms = coldTaskBindings(owner, baseDealId, xoDealId);
        const taskDeadline = deadline.toFutureTaskDeadline();
        this.logger.log(
            `[deadline][task] owner=${key} DEADLINE="${taskDeadline}" ` +
                `(server-time Москва) debug=${JSON.stringify(deadline.debug())}`,
        );
        const fullXoName = `${EVENT_TYPE_NAME} ${name}`;
        const addColdTaskData = {
            RESPONSIBLE_ID: responsibleId,
            TITLE: fullXoName,
            DEADLINE: taskDeadline,
            UF_CRM_TASK: ufCrms,
            GROUP_ID: tasksGroupId,
        };
        this.logger.log(
            `[DEADLINE][task][SEND] owner=${key} cmdKey=${addColdTaskKey} ` +
                `tasks.task.add DEADLINE="${taskDeadline}" (Москва) ` +
                `payload=${JSON.stringify(addColdTaskData)}`,
        );
        buffer.queue(() =>
            this.bitrix.batch.task.add(addColdTaskKey, addColdTaskData),
        );
    }
}
