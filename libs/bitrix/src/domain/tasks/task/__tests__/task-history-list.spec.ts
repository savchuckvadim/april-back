import { BitrixBaseApi } from 'src/modules/bitrix/core/base/bitrix-base-api';
import { BX_TASK_HISTORY_FIELD } from '../interface/task-history.interface';
import { BxTaskRepository } from '../repository/task.repository';
import { BxTaskBatchService } from '../services/task.batch.service';
import { BxTaskService } from '../services/task.service';

/**
 * `tasks.task.history.list`: параметры уходят как в документации (taskId,
 * filter { FIELD }, order, start из `next`), метод собирается из enum'ов —
 * строкой `tasks.task.history.list`, одна задача на batch-команду.
 */
describe('tasks.task.history.list — история задачи', () => {
    const setup = () => {
        const callType = jest.fn().mockResolvedValue({ result: { list: [] } });
        const addCmdBatchType = jest.fn();
        const api = { callType, addCmdBatchType } as unknown as BitrixBaseApi;
        return { api, callType, addCmdBatchType };
    };

    it('одиночный вызов: документированные параметры как есть', async () => {
        const { api, callType } = setup();

        await new BxTaskRepository(api).historyList({
            taskId: 829633,
            filter: { FIELD: BX_TASK_HISTORY_FIELD.DEADLINE },
            order: { createdDate: 'asc' },
        });

        expect(callType).toHaveBeenCalledWith('tasks', 'task', 'history.list', {
            taskId: 829633,
            filter: { FIELD: 'DEADLINE' },
            order: { createdDate: 'asc' },
        });
    });

    it('сервис: дочитка страницы — start из next прошлого ответа', async () => {
        const { api, callType } = setup();
        const service = new BxTaskService();
        service.init(api);

        await service.historyList({ taskId: 829633, start: 50 });

        expect(callType).toHaveBeenCalledWith('tasks', 'task', 'history.list', {
            taskId: 829633,
            start: 50,
        });
    });

    it('batch: одна команда на задачу со своим ключом', () => {
        const { api, addCmdBatchType } = setup();
        const batch = new BxTaskBatchService();
        batch.init(api);

        batch.historyList('hist_829633_0', { taskId: 829633 });
        batch.historyList('hist_817903_0', { taskId: 817903 });

        expect(addCmdBatchType.mock.calls).toEqual([
            [
                'hist_829633_0',
                'tasks',
                'task',
                'history.list',
                { taskId: 829633 },
            ],
            [
                'hist_817903_0',
                'tasks',
                'task',
                'history.list',
                { taskId: 817903 },
            ],
        ]);
    });
});
