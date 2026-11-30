import { BitrixBaseApi } from 'src/modules/bitrix/core/base/bitrix-base-api';
import { BxActivityRepository } from '../bx-activity.repository';
import { ActivityService } from '../services/bx-activity.service';

/**
 * crm.activity.binding.list — связи дела с элементами CRM. Нужен сканеру
 * звонков: у звонка из карточки контакта в связях есть и контакт, и компания.
 * Метод по MCP b24-dev-mcp: параметр activityId (число), ответ — массив
 * { entityTypeId, entityId } одним списком, без страниц.
 */
describe('BxActivityRepository.bindingList', () => {
    let call: jest.Mock;
    let repo: BxActivityRepository;

    beforeEach(() => {
        call = jest.fn();
        repo = new BxActivityRepository({ call } as unknown as BitrixBaseApi);
    });

    it('зовёт crm.activity.binding.list с плоским параметром activityId-числом', async () => {
        call.mockResolvedValue({ result: [] });
        await repo.bindingList('622561');
        expect(call).toHaveBeenCalledWith('crm.activity.binding.list', {
            activityId: 622561,
        });
    });

    it('отдаёт связи как есть', async () => {
        const bindings = [
            { entityTypeId: 3, entityId: 11 },
            { entityTypeId: 4, entityId: 22 },
        ];
        call.mockResolvedValue({ result: bindings });
        await expect(repo.bindingList(622561)).resolves.toEqual(bindings);
    });

    it('ответ без result, null или не массив — пустой список', async () => {
        call.mockResolvedValueOnce({});
        await expect(repo.bindingList(1)).resolves.toEqual([]);
        call.mockResolvedValueOnce(null);
        await expect(repo.bindingList(1)).resolves.toEqual([]);
        call.mockResolvedValueOnce({ result: 'нет' });
        await expect(repo.bindingList(1)).resolves.toEqual([]);
    });

    it('ошибка Битрикса пробрасывается вызывающему', async () => {
        call.mockRejectedValue(new Error('NOT_FOUND'));
        await expect(repo.bindingList(1)).rejects.toThrow('NOT_FOUND');
    });

    it('сервис доступен как bitrix.activity.bindingList и ходит через репозиторий', async () => {
        const service = new ActivityService();
        service.init({ call } as unknown as BitrixBaseApi);
        call.mockResolvedValue({ result: [{ entityTypeId: 4, entityId: 9 }] });
        await expect(service.bindingList(5)).resolves.toEqual([
            { entityTypeId: 4, entityId: 9 },
        ]);
    });
});
