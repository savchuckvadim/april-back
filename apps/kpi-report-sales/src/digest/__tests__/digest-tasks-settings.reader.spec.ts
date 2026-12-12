import { ETimeZone } from '@lib/shared/lib/date';
import { fallbackWorkingHours } from '@lib/portal-working-hours';
import { DigestTasksSettingsReader } from '../services/digest-tasks-settings.reader';

/**
 * Настройка `digest_tasks_enabled` и начало рабочего дня портала: график
 * читается только при включённой настройке; сбои — fail-open.
 */
function createReader(options: {
    enabled?: boolean;
    settingsFail?: boolean;
    startHour?: number;
    hoursFail?: boolean;
}) {
    const appSettings = {
        resolve: jest.fn(() =>
            options.settingsFail
                ? Promise.reject(new Error('db down'))
                : Promise.resolve({ digestTasksEnabled: options.enabled }),
        ),
    };
    const workingHours = {
        resolve: jest.fn(() =>
            options.hoursFail
                ? Promise.reject(new Error('pbx down'))
                : Promise.resolve({
                      hours: {
                          ...fallbackWorkingHours(),
                          startHour: options.startHour ?? 9,
                          source: 'portal' as const,
                      },
                      timezone: ETimeZone.EUROPE_MOSCOW,
                  }),
        ),
    };
    const reader = new DigestTasksSettingsReader(
        appSettings as never,
        workingHours as never,
    );
    return { reader, appSettings, workingHours };
}

describe('DigestTasksSettingsReader', () => {
    it('выключено (по умолчанию) — график портала не читается', async () => {
        const { reader, workingHours, appSettings } = createReader({
            enabled: false,
        });

        await expect(reader.read('a.bitrix24.ru')).resolves.toEqual({
            enabled: false,
            dayStartHour: 9,
        });
        expect(appSettings.resolve).toHaveBeenCalledWith(
            'a.bitrix24.ru',
            'kpi-sales',
        );
        expect(workingHours.resolve).not.toHaveBeenCalled();
    });

    it('включено — начало рабочего дня из графика портала', async () => {
        const { reader } = createReader({ enabled: true, startHour: 8.5 });

        await expect(reader.read('a.bitrix24.ru')).resolves.toEqual({
            enabled: true,
            dayStartHour: 8.5,
        });
    });

    it('график не прочитан — 9:00; настройки не прочитаны — задачи выключены', async () => {
        await expect(
            createReader({ enabled: true, hoursFail: true }).reader.read('a'),
        ).resolves.toEqual({ enabled: true, dayStartHour: 9 });
        await expect(
            createReader({ settingsFail: true }).reader.read('a'),
        ).resolves.toEqual({ enabled: false, dayStartHour: 9 });
    });
});
