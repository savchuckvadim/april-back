import { BadRequestException } from '@nestjs/common';
import { REPORT_TASK_STORE_MODE } from '@lib/portal-lib/store/app-settings';
import {
    factRow,
    taskStoreFixture,
    type TaskStoreFixtureOptions,
} from '../../task-store/source/__tests__/task-store-source.fixture';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { DigestTasksListService } from '../services/digest-tasks-list.service';
import type { DigestTasksSettings } from '../services/digest-tasks-settings.reader';
import type {
    DigestTaskRow,
    DigestTasksUserPartition,
} from '../types/digest-tasks.type';
import { TZ } from './digest-tasks.fixture';

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const DAY = '2026-12-11' as IsoDate;

const everRow = (id: number): DigestTaskRow => ({
    id,
    title: `Задача ${id}`,
    responsibleId: 42,
    createdAt: '2026-12-11T10:00:00.000Z',
    deadlineNow: '2026-12-11T12:00:00.000Z',
    deadlineAtStart: null,
    closedAt: null,
    closed: false,
    morning: false,
    morningNight: false,
    ever: true,
    everKind: id % 2 ? 'addedCreated' : 'addedMovedIn',
    movedAway: false,
    now: true,
    nowKind: 'open',
    closedInDay: false,
    closedKind: null,
    crm: ['CO_15'],
});

const PARTITION: DigestTasksUserPartition = {
    date: DAY,
    userId: 42,
    dayStart: '2026-12-11T06:00:00.000Z',
    morningKnown: true,
    rows: Array.from({ length: 120 }, (_, index) => everRow(index + 1)),
    historyMissing: 0,
    pagesTruncated: false,
    truncated: false,
    computedAt: '2026-12-11T12:30:00.000Z',
};

/** Та же партиция, собранная из базы задач: без названий и привязок CRM. */
const textless = (
    partition: DigestTasksUserPartition,
): DigestTasksUserPartition => ({
    ...partition,
    rows: partition.rows.map(row => ({ ...row, title: '', crm: [] })),
    textless: true,
});

function createService(
    options: {
        cached?: DigestTasksUserPartition | null;
        settings?: DigestTasksSettings;
        groupId?: number;
        store?: TaskStoreFixtureOptions;
        /** Тексты из кэша (id → название). */
        cachedTexts?: Record<number, string>;
        textsFail?: boolean;
    } = {},
) {
    const pending: string[] = [];
    const filters = new Map<string, Record<string, unknown>>();
    const getList = jest.fn<void, [string, Record<string, unknown>?]>(
        (key, filter) => {
            pending.push(key);
            filters.set(key, filter ?? {});
        },
    );
    const callBatchWithConcurrency = jest.fn(() => {
        if (
            options.textsFail &&
            pending.some(key => key.startsWith('task_texts_'))
        ) {
            pending.splice(0);
            return Promise.reject(new Error('Битрикс недоступен'));
        }
        const result: Record<string, unknown> = {};
        for (const key of pending.splice(0)) {
            const ids = filters.get(key)?.['ID'];
            if (key.startsWith('task_texts_') && Array.isArray(ids)) {
                // Задача 60 удалена — Битрикс её не отдаёт.
                result[key] = {
                    tasks: ids
                        .map(Number)
                        .filter(id => id !== 60)
                        .map(id => ({
                            id: String(id),
                            title: `Название ${id}`,
                            ufCrmTask: ['D_7'],
                        })),
                };
                continue;
            }
            result[key] = {
                tasks:
                    key === 'tasks_user_42_0'
                        ? [
                              {
                                  id: '5',
                                  title: 'Холодный обзвон',
                                  createdDate: '2026-12-11T13:00:00+03:00',
                                  changedDate: '2026-12-11T13:00:00+03:00',
                                  deadline: '2026-12-11T13:09:00+03:00',
                                  realStatus: '2',
                              },
                          ]
                        : [],
            };
        }
        return Promise.resolve([
            { result, result_error: {}, result_total: {}, result_next: {} },
        ] as unknown as IBitrixBatchResponseResult[]);
    });
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix: {
                    batch: { task: { getList, historyList: jest.fn() } },
                    api: { callBatchWithConcurrency },
                },
                PortalModel: {
                    getTimezone: () => TZ,
                    getConfiguredSalesTaskGroupId: () => options.groupId,
                },
            }),
        ),
    };
    const partitions = {
        get: jest.fn(() => Promise.resolve(options.cached ?? null)),
        getMany: jest.fn((_domain: string, keys: readonly string[]) =>
            Promise.resolve(
                keys.map(key => {
                    const id = Number(/task-text:(\d+)$/.exec(key)?.[1]);
                    const title = options.cachedTexts?.[id];
                    return title ? { title, crm: [] } : null;
                }),
            ),
        ),
        setMany: jest.fn(() => Promise.resolve()),
        setVolatileMany: jest.fn<Promise<void>, [string, readonly unknown[]]>(
            () => Promise.resolve(),
        ),
    };
    const settings = {
        read: jest.fn(() =>
            Promise.resolve(
                options.settings ?? { enabled: true, dayStartHour: 9 },
            ),
        ),
    };
    const store = taskStoreFixture(options.store);
    const service = new DigestTasksListService(
        pbx as never,
        partitions as never,
        settings as never,
        store.source as never,
    );
    return { service, pbx, partitions, settings, getList, filters, store };
}

const query = {
    domain: DOMAIN,
    date: DAY,
    userId: 42,
    metric: 'ever' as const,
};

describe('DigestTasksListService: список задач за числом', () => {
    it('страницы: вторая страница по 50 из 120, ссылка на задачу, колонки строки', async () => {
        const { service, pbx } = createService({ cached: PARTITION });

        const page = await service.list({ ...query, page: 2, pageSize: 50 });

        expect(page.total).toBe(120);
        expect(page.rows).toHaveLength(50);
        expect(page.rows[0].id).toBe(51);
        expect(page.rows[0].url).toBe(
            `https://${DOMAIN}/company/personal/user/42/tasks/task/view/51/`,
        );
        expect(page.rows[0].flags).toEqual({
            morning: false,
            morningNight: false,
            ever: true,
            movedAway: false,
            now: true,
            closed: false,
        });
        expect(page).toMatchObject({
            page: 2,
            pageSize: 50,
            computedAt: PARTITION.computedAt,
            dayStart: PARTITION.dayStart,
            morningKnown: true,
            truncated: false,
        });
        // Партиция в кэше — в Битрикс не ходим.
        expect(pbx.init).not.toHaveBeenCalled();
    });

    it('разбивка колонки: ever:addedCreated — только созданные после начала дня', async () => {
        const { service } = createService({ cached: PARTITION });

        const page = await service.list({
            ...query,
            part: 'ever:addedCreated',
            pageSize: 100,
        });

        expect(page.total).toBe(60);
        expect(page.rows.every(row => row.everKind === 'addedCreated')).toBe(
            true,
        );
    });

    it('разбивка не от этой колонки — 400', async () => {
        const { service } = createService({ cached: PARTITION });

        await expect(
            service.list({
                ...query,
                metric: 'closed',
                part: 'ever:movedAway',
            }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('страница больше 100 строк не бывает; за пределами — пусто', async () => {
        const { service } = createService({ cached: PARTITION });

        expect((await service.list({ ...query, pageSize: 500 })).pageSize).toBe(
            100,
        );
        expect(
            (await service.list({ ...query, page: 5, pageSize: 50 })).rows,
        ).toEqual([]);
    });

    it('партиции нет в кэше — собирается тем же загрузчиком и кладётся в кэш', async () => {
        const { service, partitions, getList } = createService({ groupId: 89 });

        const page = await service.list(
            { ...query, metric: 'now' },
            new Date('2026-12-12T10:00:00+03:00'),
        );

        expect(getList).toHaveBeenCalled();
        expect(partitions.setMany).toHaveBeenCalledTimes(1);
        expect(page.total).toBe(1);
        expect(page.rows[0]).toMatchObject({
            id: 5,
            title: 'Холодный обзвон',
            everKind: 'addedCreated',
            nowKind: 'open',
        });
    });

    it('партиции нет, задачи в дайджесте выключены — 400 без запросов к Битриксу', async () => {
        const { service, pbx } = createService({
            settings: { enabled: false, dayStartHour: 9 },
            groupId: 89,
        });

        await expect(service.list(query)).rejects.toBeInstanceOf(
            BadRequestException,
        );
        expect(pbx.init).not.toHaveBeenCalled();
    });

    it('партиция из базы — названия и CRM дочитываются только для своей страницы, кэш берётся', async () => {
        const { service, getList, filters, partitions } = createService({
            cached: textless(PARTITION),
            cachedTexts: { 51: 'Из кэша 51' },
        });

        const page = await service.list({ ...query, page: 2, pageSize: 50 });

        expect(page.rows).toHaveLength(50);
        // Одна команда, только промахи кэша своей страницы (52…100).
        expect(getList).toHaveBeenCalledTimes(1);
        expect(filters.get('task_texts_0')).toEqual({
            ID: Array.from({ length: 49 }, (_, index) => index + 52),
        });
        expect(page.rows[0]).toMatchObject({
            id: 51,
            title: 'Из кэша 51',
            crm: [],
        });
        expect(page.rows[1]).toMatchObject({
            id: 52,
            title: 'Название 52',
            crm: ['D_7'],
        });
        // Битрикс задачу не отдал — понятное название, не пустое.
        expect(page.rows.find(row => row.id === 60)).toMatchObject({
            title: 'Задача №60',
            crm: [],
        });
        expect(partitions.setVolatileMany).toHaveBeenCalledWith(
            DOMAIN,
            expect.arrayContaining([
                {
                    key: expect.stringMatching(/task-text:52$/) as string,
                    data: { title: 'Название 52', crm: ['D_7'] },
                    ttlSeconds: 86_400,
                },
            ]),
        );
        expect(partitions.setVolatileMany.mock.calls[0][1]).toHaveLength(48);
    });

    it('названия не дочитались (сбой Битрикса) — список не падает, «Задача №…»', async () => {
        const { service } = createService({
            cached: textless(PARTITION),
            textsFail: true,
        });

        const page = await service.list({ ...query, pageSize: 2 });

        expect(page.rows.map(row => row.title)).toEqual([
            'Задача №1',
            'Задача №2',
        ]);
    });

    it('партиция из Битрикса (с текстами) — названия не дочитываются', async () => {
        const { service, pbx } = createService({ cached: PARTITION });

        await service.list({ ...query, pageSize: 10 });

        expect(pbx.init).not.toHaveBeenCalled();
    });

    it('партиции нет, режим on — собирается из базы, тексты дочитываются для страницы', async () => {
        const { service, getList, store } = createService({
            groupId: 89,
            store: {
                mode: REPORT_TASK_STORE_MODE.on,
                rows: [
                    factRow(5, {
                        responsibleId: 42,
                        createdAt: new Date('2026-12-11T10:00:00Z'),
                        changedAt: new Date('2026-12-11T10:00:00Z'),
                        deadlineAt: new Date('2026-12-11T10:09:00Z'),
                    }),
                ],
            },
        });

        const page = await service.list(
            { ...query, metric: 'now' },
            new Date('2026-12-12T10:00:00+03:00'),
        );

        expect(store.facts.findInRanges).toHaveBeenCalledTimes(1);
        expect(getList.mock.calls.map(([key]) => key)).toEqual([
            'task_texts_0',
        ]);
        expect(page.rows[0]).toMatchObject({
            id: 5,
            title: 'Название 5',
            crm: ['D_7'],
        });
    });

    it('партиции нет, группа обзвона не задана — 400 без запросов задач', async () => {
        const { service, getList } = createService();

        await expect(service.list(query)).rejects.toThrow(
            /Группа задач обзвона/,
        );
        expect(getList).not.toHaveBeenCalled();
    });
});
