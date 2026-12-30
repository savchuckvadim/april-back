import { PBXService } from '@/modules/pbx';
import { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { TelegramService } from '@lib/telegram/telegram.service';
import { TaskGroupsService } from '../task-groups.service';

const find = (
    domain: string,
    signalsTaskGroupIds: string,
    callingGroups: { group: string; bitrixId: number }[] = [],
) => {
    const portal = new PortalModel(
        { domain, callingGroups } as unknown as IPortal,
        {} as TelegramService,
    );
    return new TaskGroupsService(
        {
            init: () => Promise.resolve({ PortalModel: portal }),
        } as unknown as PBXService,
        {
            resolve: () => Promise.resolve({ signalsTaskGroupIds }),
        } as unknown as PortalAppSettingsService,
    ).find(domain);
};

describe('группы задач отдела сервиса', () => {
    it('группы сигналов из админки — все выбранные', async () => {
        await expect(
            find('april-garant.bitrix24.ru', '34, 66', [
                { group: 'sales', bitrixId: 41 },
                { group: 'service', bitrixId: 9 },
            ]),
        ).resolves.toEqual({ calls: 9, signals: [34, 66] });
    });

    it('в админке не выбраны — прежняя группа портала', async () => {
        await expect(find('gsr.bitrix24.ru', '')).resolves.toEqual({
            calls: null,
            signals: [9],
        });
    });

    it('новый портал без настроек — групп нет', async () => {
        await expect(find('example.bitrix24.ru', '')).resolves.toEqual({
            calls: null,
            signals: [],
        });
    });
});
