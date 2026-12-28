import { BitrixService } from '@/modules/bitrix';
import {
    ServiceSignal,
    SignalTaskRow,
    SignalWindow,
} from '../types/service-signal.type';
import { toServiceSignal } from '../lib/service-signal.mapper';

const TASK_SELECT = [
    'ID',
    'TITLE',
    'DESCRIPTION',
    'CREATED_DATE',
    'DEADLINE',
    'PRIORITY',
    'RESPONSIBLE_ID',
    'UF_CRM_TASK',
];

/** Задачи групп сервисных сигналов, созданные в окне поиска. */
export class SignalTaskReader {
    constructor(private readonly bitrix: BitrixService) {}

    async load(
        groupIds: readonly number[],
        window: SignalWindow,
    ): Promise<ServiceSignal[]> {
        const signals = new Map<number, ServiceSignal>();
        for (const groupId of groupIds) {
            const { tasks } = await this.bitrix.task.getAll(
                {
                    GROUP_ID: groupId,
                    '>=CREATED_DATE': window.from.toISOString(),
                    '<=CREATED_DATE': window.to.toISOString(),
                },
                TASK_SELECT,
            );
            for (const task of tasks as unknown as SignalTaskRow[]) {
                const signal = toServiceSignal(task);
                if (signal) signals.set(signal.taskId, signal);
            }
        }
        return [...signals.values()];
    }
}
