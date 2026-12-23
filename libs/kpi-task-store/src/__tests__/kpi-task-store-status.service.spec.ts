import { ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { isKpiTaskStoreSchemaMissing } from '../lib/kpi-task-store-errors.util';
import { isKpiTaskClosedStatus } from '../lib/kpi-task-status.util';
import { KpiTaskStoreSettingsReader } from '../services/kpi-task-store-settings.reader';
import { KpiTaskStoreStatusService } from '../services/kpi-task-store-status.service';
import type { KpiTaskSyncState } from '../types/kpi-task-sync.type';

const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-23T07:00:00Z');

const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('нет таблицы', {
        code,
        clientVersion: 'test',
    });

const state: KpiTaskSyncState = {
    portalId: 1n,
    groupId: 89,
    cursorChangedAt: new Date('2026-12-23T06:45:00Z'),
    fullLoadedAt: new Date('2026-12-21T00:42:00Z'),
    openReloadedAt: null,
    deltaAt: new Date('2026-12-23T06:46:00Z'),
    status: 'ok',
    rowsCount: 44_438,
    error: null,
    createdAt: new Date('2026-12-21T00:10:00Z'),
    updatedAt: new Date('2026-12-23T06:46:00Z'),
};

describe('KpiTaskStoreStatusService', () => {
    const setup = (sync: KpiTaskSyncState | null, findError?: Error) => {
        const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
        const settings = {
            forDomain: jest.fn(() =>
                Promise.resolve({ mode: 'shadow', refreshIntervalMin: 30 }),
            ),
        };
        const syncs = {
            find: jest.fn(() =>
                findError ? Promise.reject(findError) : Promise.resolve(sync),
            ),
        };
        const facts = {
            stats: jest.fn(() =>
                Promise.resolve({
                    rows: 44_438,
                    open: 8_445,
                    overdueNow: 6_579,
                }),
            ),
        };
        return {
            service: new KpiTaskStoreStatusService(
                portals as never,
                settings as never,
                syncs as never,
                facts as never,
            ),
            facts,
        };
    };

    it('режим, интервал, строка загрузки с датами ISO и числа базы', async () => {
        const { service, facts } = setup(state);
        expect(await service.status(DOMAIN, NOW)).toEqual({
            domain: DOMAIN,
            mode: 'shadow',
            refreshIntervalMin: 30,
            sync: {
                groupId: 89,
                cursorChangedAt: '2026-12-23T06:45:00.000Z',
                fullLoadedAt: '2026-12-21T00:42:00.000Z',
                openReloadedAt: null,
                deltaAt: '2026-12-23T06:46:00.000Z',
                status: 'ok',
                rowsCount: 44_438,
                error: null,
                updatedAt: '2026-12-23T06:46:00.000Z',
            },
            rows: 44_438,
            open: 8_445,
            overdueNow: 6_579,
            checkedAt: '2026-12-23T07:00:00.000Z',
        });
        expect(facts.stats).toHaveBeenCalledWith(1n, NOW);
    });

    it('загрузки ещё не было — sync = null', async () => {
        const { service } = setup(null);
        expect((await service.status(DOMAIN, NOW)).sync).toBeNull();
    });

    it('таблиц нет (миграции не применены) — 503 с понятным текстом', async () => {
        const { service } = setup(null, prismaError('P2021'));
        await expect(service.status(DOMAIN, NOW)).rejects.toBeInstanceOf(
            ServiceUnavailableException,
        );
    });

    it('другая ошибка базы — как есть', async () => {
        const { service } = setup(null, new Error('соединение оборвалось'));
        await expect(service.status(DOMAIN, NOW)).rejects.toThrow(
            'соединение оборвалось',
        );
    });
});

describe('помощники хранилища задач', () => {
    it('«нет таблицы» и «нет колонки» — признак отсутствия схемы, остальное — нет', () => {
        expect(isKpiTaskStoreSchemaMissing(prismaError('P2021'))).toBe(true);
        expect(isKpiTaskStoreSchemaMissing(prismaError('P2022'))).toBe(true);
        expect(isKpiTaskStoreSchemaMissing(prismaError('P2002'))).toBe(false);
        expect(isKpiTaskStoreSchemaMissing(new Error('P2021'))).toBe(false);
    });

    it('закрыты «ждёт контроля» (4) и «завершена» (5), остальные — открыты', () => {
        expect([1, 2, 3, 4, 5, 6, 7].filter(isKpiTaskClosedStatus)).toEqual([
            4, 5,
        ]);
    });
});

describe('KpiTaskStoreSettingsReader', () => {
    const reader = (
        values: Record<string, unknown>,
        records: { domain: string; settings: Record<string, unknown> }[] = [],
    ) =>
        new KpiTaskStoreSettingsReader({
            resolve: jest.fn(() => Promise.resolve(values)),
            listByAppCode: jest.fn(() => Promise.resolve(records)),
        } as never);

    it('у портала: мусор — выключено и 15 минут', async () => {
        expect(
            await reader({
                reportTaskStoreMode: 'вкл',
                reportTaskStoreRefreshIntervalMin: 'часто',
            }).forDomain(DOMAIN),
        ).toEqual({ mode: 'off', refreshIntervalMin: 15 });
        expect(
            await reader({
                reportTaskStoreMode: 'on',
                reportTaskStoreRefreshIntervalMin: 60,
            }).forDomain(DOMAIN),
        ).toEqual({ mode: 'on', refreshIntervalMin: 60 });
    });

    it('по всем порталам: только режимы shadow и on, интервал из сырых ключей', async () => {
        const portals = await reader({}, [
            { domain: 'a.bitrix24.ru', settings: {} },
            {
                domain: 'b.bitrix24.ru',
                settings: {
                    report_task_store_mode: 'shadow',
                    report_task_store_refresh_interval_min: 30,
                },
            },
            {
                domain: 'c.bitrix24.ru',
                settings: { report_task_store_mode: 'on' },
            },
            {
                domain: 'd.bitrix24.ru',
                settings: { report_task_store_mode: 'off' },
            },
        ]).enabledPortals();
        expect(portals).toEqual([
            { domain: 'b.bitrix24.ru', mode: 'shadow', refreshIntervalMin: 30 },
            { domain: 'c.bitrix24.ru', mode: 'on', refreshIntervalMin: 15 },
        ]);
    });
});
