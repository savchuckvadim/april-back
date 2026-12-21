import type { AppCacheService } from '@lib/app-cache';
import type {
    BxDepartmentStructureService,
    BxSuperUserService,
} from '@lib/bx-department';
import type {
    KpiDayStorePortalResolver,
    KpiEventFactRepository,
} from '@lib/kpi-day-store';
import type { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { KpiRecordTagsAccessService } from '../services/kpi-record-tags-access.service';
import {
    KpiRecordTagsJournalService,
    type KpiRecordTagsJournalEntry,
} from '../services/kpi-record-tags-journal.service';
import { KpiRecordTagsStoreService } from '../services/kpi-record-tags-store.service';

/** Сервисы «Изменить признаки» без Битрикса: права, журнал, хранилище. */
describe('KpiRecordTagsAccessService', () => {
    const input = {
        domain: 'd.bitrix24.ru',
        requesterId: 1,
        responsibleId: 10,
        createdAt: new Date(),
    };
    const make = (
        superUser: boolean | Error,
        structure: Record<string, unknown> | Error,
    ) => {
        const getStructure = jest.fn(() =>
            structure instanceof Error
                ? Promise.reject(structure)
                : Promise.resolve(structure),
        );
        const service = new KpiRecordTagsAccessService(
            {
                isSuperUser: () =>
                    superUser instanceof Error
                        ? Promise.reject(superUser)
                        : Promise.resolve(superUser),
            } as unknown as BxSuperUserService,
            { getStructure } as unknown as BxDepartmentStructureService,
        );
        return { service, getStructure };
    };

    it('суперпользователь — структуру не читаем', async () => {
        const { service, getStructure } = make(true, new Error('нет'));

        expect(await service.check(input)).toMatchObject({
            allowed: true,
            role: 'superuser',
        });
        expect(getStructure).not.toHaveBeenCalled();
    });

    it('руководитель по структуре — с именем для журнала', async () => {
        const { service } = make(false, {
            currentUser: {
                headOf: 'group',
                subordinateIds: [10],
                isSuperUser: false,
            },
            department: {
                allUsers: [{ ID: 1, NAME: 'Пётр', LAST_NAME: 'Иванов' }],
            },
            salesDepartments: [],
        });

        expect(await service.check(input)).toMatchObject({
            allowed: true,
            role: 'head',
            requesterName: 'Иванов Пётр',
        });
    });

    it('структура не прочиталась — чужая запись «не удалось проверить»', async () => {
        const { service } = make(false, new Error('битрикс недоступен'));

        expect(await service.check(input)).toMatchObject({
            allowed: false,
            reason: 'unavailable',
            requesterName: null,
        });
    });
});

describe('KpiRecordTagsJournalService', () => {
    const entry = (n: number): KpiRecordTagsJournalEntry => ({
        at: `2026-12-21T09:00:0${n}.000Z`,
        by: { id: 1, name: null, role: 'head' },
        responsibleId: 10,
        kpiElementId: 900,
        historyElementId: 901,
        uniqElementIds: [],
        eventDate: '15.11.2026 12:00:01',
        before: ['vip'],
        after: [],
        saleSource: null,
        storeUpdated: 0,
        failedRows: [],
        dealSyncFailed: false,
    });

    it('дописывает правку к журналу записи: app, ключ — id KPI, группа — месяц', async () => {
        const set = jest.fn().mockResolvedValue({});
        const journal = new KpiRecordTagsJournalService({
            get: jest.fn().mockResolvedValue({ entries: [entry(1)] }),
            set,
        } as unknown as AppCacheService);

        await journal.append('d.bitrix24.ru', '2026-11', entry(2));

        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                app: 'kpi-record-tags',
                domain: 'd.bitrix24.ru',
                key: '900',
                group: '2026-11',
                data: { entries: [entry(1), entry(2)] },
                ttlSeconds: 400 * 24 * 60 * 60,
            }),
        );
    });

    it('сбой кэша правку не роняет', async () => {
        const journal = new KpiRecordTagsJournalService({
            get: jest.fn().mockRejectedValue(new Error('redis down')),
            set: jest.fn(),
        } as unknown as AppCacheService);

        await expect(
            journal.append('d.bitrix24.ru', null, entry(1)),
        ).resolves.toBeUndefined();
    });
});

describe('KpiRecordTagsStoreService', () => {
    const make = (mode: string | Error) => {
        const updateTags = jest.fn().mockResolvedValue(1);
        const service = new KpiRecordTagsStoreService(
            { updateTags } as unknown as KpiEventFactRepository,
            {
                requirePortalId: jest.fn().mockResolvedValue(7n),
            } as unknown as KpiDayStorePortalResolver,
            {
                resolve: () =>
                    mode instanceof Error
                        ? Promise.reject(mode)
                        : Promise.resolve({ reportDayStoreMode: mode }),
            } as unknown as PortalAppSettingsService,
        );
        return { service, updateTags };
    };

    it('признаки каждой строки — своим вызовом; итог — сумма', async () => {
        const { service, updateTags } = make('off');
        const syncedAt = new Date();

        const updated = await service.updateTags(
            'd.bitrix24.ru',
            [
                { elementId: 900, tags: ['vip'] },
                { elementId: 902, tags: [] },
            ],
            syncedAt,
        );

        expect(updated).toBe(2);
        expect(updateTags).toHaveBeenNthCalledWith(
            1,
            7n,
            [900],
            ['vip'],
            syncedAt,
        );
        expect(updateTags).toHaveBeenNthCalledWith(2, 7n, [902], [], syncedAt);
    });

    it('закрытый месяц и отчёт не из хранилища — подсказка «Пересчитать»', async () => {
        const { service } = make('shadow');

        expect(await service.closedMonthNotice('d', '2026-11', '2026-12')).toBe(
            'В отчёте за ноябрь 2026 изменение будет видно после «Пересчитать».',
        );
    });

    it('текущий месяц или режим «из хранилища» — без подсказки', async () => {
        expect(
            await make('off').service.closedMonthNotice(
                'd',
                '2026-12',
                '2026-12',
            ),
        ).toBeNull();
        expect(
            await make('on').service.closedMonthNotice(
                'd',
                '2026-11',
                '2026-12',
            ),
        ).toBeNull();
    });

    it('настройки не прочитаны — считаем «не из хранилища», подсказка есть', async () => {
        expect(
            await make(new Error('down')).service.closedMonthNotice(
                'd',
                '2026-10',
                '2026-12',
            ),
        ).toContain('октябрь 2026');
    });
});
