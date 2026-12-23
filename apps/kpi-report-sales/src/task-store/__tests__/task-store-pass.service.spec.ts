import { Logger } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import type { KpiTaskSyncState } from '@lib/kpi-task-store';
import { ETimeZone } from '@lib/shared/lib/date';
import { KpiTaskStorePassService } from '../services/task-store-pass.service';
import {
    DOMAIN,
    factRow,
    FakeTaskBitrix,
    GROUP,
    MemoryFacts,
    rawTask,
    rawTasks,
    syncState,
} from './task-store.fixture';

const NOW = new Date('2026-12-23T06:15:00Z');

interface SetupOptions {
    sync?: KpiTaskSyncState | null;
    groupId?: number | undefined;
    tasks?: ReturnType<typeof rawTasks>;
    lockFree?: boolean;
    facts?: MemoryFacts;
    findError?: Error;
}

const setup = (options: SetupOptions = {}) => {
    const bitrix = new FakeTaskBitrix(options.tasks ?? []);
    const groupId = 'groupId' in options ? options.groupId : GROUP;
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix,
                PortalModel: {
                    getConfiguredSalesTaskGroupId: () => groupId,
                    getTimezone: () => ETimeZone.EUROPE_MOSCOW,
                },
            }),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const facts = options.facts ?? new MemoryFacts();
    const sync = 'sync' in options ? options.sync : syncState();
    const syncs = {
        find: jest.fn(() =>
            options.findError
                ? Promise.reject(options.findError)
                : Promise.resolve(sync ?? null),
        ),
        write: jest.fn(() => Promise.resolve()),
        markLoading: jest.fn(() => Promise.resolve()),
        markError: jest.fn(() => Promise.resolve()),
    };
    const lock = {
        key: 'k',
        token: 't',
        renewTimer: setInterval(() => undefined, 1e9),
    };
    clearInterval(lock.renewTimer);
    const locks = {
        acquire: jest.fn(() =>
            Promise.resolve(options.lockFree === false ? null : lock),
        ),
        release: jest.fn(() => Promise.resolve()),
        holder: jest.fn(() =>
            Promise.resolve({
                kind: 'full-reload',
                startedAt: new Date(NOW.getTime() - 42_000),
            }),
        ),
    };
    const service = new KpiTaskStorePassService(
        pbx as never,
        portals as never,
        facts as never,
        syncs as never,
        locks as never,
    );
    return { service, bitrix, syncs, locks, facts, pbx };
};

const now = () => NOW;

describe('KpiTaskStorePassService (проход портала: замок, строка состояния, журнал)', () => {
    let log: jest.SpyInstance;
    let warn: jest.SpyInstance;
    let error: jest.SpyInstance;
    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('дочитка: loading → ok с курсором, отметкой и числом строк; строка журнала', async () => {
        const { service, syncs, locks } = setup({
            tasks: [rawTask(5, { changedDate: '2026-12-23T09:10:00+03:00' })],
        });
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: true,
            now,
        });
        expect(result).toEqual({
            domain: DOMAIN,
            kind: 'delta',
            outcome: 'done',
            reason: null,
            deltaAt: NOW,
        });
        expect(syncs.markLoading).toHaveBeenCalledWith(1n, NOW);
        expect(syncs.write).toHaveBeenCalledWith(
            1n,
            {
                status: 'ok',
                error: null,
                rowsCount: 1,
                cursorChangedAt: new Date('2026-12-23T06:10:00Z'),
                deltaAt: NOW,
            },
            NOW,
        );
        expect(locks.release).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(
            `[task-store] ${DOMAIN} дочитка: прочитано 1, записано 1, удалено 0, ` +
                'курсор 2026-12-23T06:10:00.000Z, запросов 1, за 0 мс',
        );
    });

    it('группа обзвона у портала не задана — пропуск без замка и без Битрикса', async () => {
        const { service, locks, bitrix } = setup({ groupId: undefined });
        const result = await service.run(DOMAIN, 'full-reload', {
            waitForLimit: true,
            now,
        });
        expect(result.outcome).toBe('skipped');
        expect(locks.acquire).not.toHaveBeenCalled();
        expect(bitrix.calls).toHaveLength(0);
    });

    it('замок занят — «locked» с тем, кто держит; строка состояния не трогается', async () => {
        const { service, syncs } = setup({ lockFree: false });
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: true,
            now,
        });
        expect(result.outcome).toBe('locked');
        expect(result.reason).toContain('полная перечитка, идёт 42 с');
        expect(syncs.markLoading).not.toHaveBeenCalled();
    });

    it('дочитка без полной загрузки — пропуск до записи в строку и без Битрикса', async () => {
        const { service, syncs, bitrix } = setup({ sync: null });
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: true,
            now,
        });
        expect(result.outcome).toBe('skipped');
        expect(result.reason).toContain('полной загрузки ещё не было');
        expect(syncs.markLoading).not.toHaveBeenCalled();
        expect(bitrix.calls).toHaveLength(0);
    });

    it('ночь: сменилась группа — вместо открытых полная, в строку — новая группа', async () => {
        const { service, syncs, bitrix } = setup({
            sync: syncState({ groupId: 41 }),
            tasks: rawTasks(3),
        });
        const result = await service.run(DOMAIN, 'open-reload', {
            waitForLimit: true,
            upgradeOpenToFull: true,
            pagePauseMs: 0,
            now,
        });
        expect(result.kind).toBe('full-reload');
        expect(bitrix.calls[0]).toEqual({ GROUP_ID: GROUP, '>ID': 0 });
        expect(syncs.write).toHaveBeenCalledWith(
            1n,
            expect.objectContaining({
                status: 'ok',
                groupId: GROUP,
                fullLoadedAt: NOW,
            }),
            NOW,
        );
    });

    it('сбой Битрикса в полной — markError, исход error, тревога; замок снят', async () => {
        const { service, syncs, locks, bitrix } = setup({ tasks: rawTasks(3) });
        bitrix.failOnCall = 1;
        const result = await service.run(DOMAIN, 'full-reload', {
            waitForLimit: true,
            pagePauseMs: 0,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(syncs.markError).toHaveBeenCalledWith(
            1n,
            'Битрикс: таймаут',
            NOW,
        );
        expect(locks.release).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining(
                'полная перечитка: не удалось — Битрикс: таймаут',
            ),
            { telegram: true, domain: DOMAIN },
        );
    });

    it('сбой дочитки — предупреждение без тревоги (следующий тик повторит)', async () => {
        const { service, bitrix } = setup();
        bitrix.failOnCall = 1;
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: true,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(error).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('дочитка: не удалось'),
        );
    });

    it('проход не дошёл по своей причине (пустая выгрузка) — статус error с текстом, отметок нет', async () => {
        const { service, syncs } = setup({
            facts: new MemoryFacts([factRow(1)]),
        });
        const result = await service.run(DOMAIN, 'full-reload', {
            waitForLimit: true,
            pagePauseMs: 0,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(syncs.write).toHaveBeenCalledWith(
            1n,
            {
                status: 'error',
                error: expect.stringContaining(
                    'не увидела ни одной задачи',
                ) as unknown,
                rowsCount: 1,
            },
            NOW,
        );
    });

    it('таблиц нет (миграции не применены) — error с понятной причиной, без тревоги', async () => {
        const missing = new Prisma.PrismaClientKnownRequestError(
            'нет таблицы',
            {
                code: 'P2021',
                clientVersion: 'test',
            },
        );
        const { service } = setup({ findError: missing });
        const result = await service.run(DOMAIN, 'full-reload', {
            waitForLimit: true,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(result.reason).toBe(
            'таблиц хранилища задач в базе нет — миграции не применены',
        );
        expect(error).not.toHaveBeenCalled();
    });

    it('лимит времени метода в ночной перечитке без ожидания — «повторить позже», без тревоги', async () => {
        const { service, bitrix } = setup({ tasks: rawTasks(3) });
        bitrix.time = {
            operating: 400,
            operating_reset_at: NOW.getTime() / 1000 + 3600,
        };
        const result = await service.run(DOMAIN, 'open-reload', {
            waitForLimit: false,
            pagePauseMs: 0,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(result.reason).toContain('повторить позже');
        expect(error).not.toHaveBeenCalled();
    });

    it('дочитка по расписанию упёрлась в 100 страниц — error с причиной и СБРОШЕННЫМ курсором (метка «курсор отстал»)', async () => {
        const changed = '2026-12-23T09:10:00+03:00';
        const { service, syncs, bitrix } = setup({
            tasks: rawTasks(100 * 50 + 1, () => ({ changedDate: changed })),
        });
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: true,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(bitrix.calls).toHaveLength(100);
        expect(syncs.write).toHaveBeenCalledWith(
            1n,
            {
                status: 'error',
                error: expect.stringContaining(
                    'дочитка упёрлась в предохранитель страниц',
                ) as unknown,
                rowsCount: 5000,
                cursorChangedAt: null,
            },
            NOW,
        );
    });

    it('курсор отстал — следующая дочитка (по расписанию или на входе) пропускается без Битрикса и без записи в строку', async () => {
        const { service, syncs, bitrix } = setup({
            sync: syncState({ cursorChangedAt: null, status: 'error' }),
            tasks: rawTasks(3),
        });
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: false,
            now,
        });
        expect(result.outcome).toBe('skipped');
        expect(result.reason).toContain('курсор сброшен');
        expect(bitrix.calls).toHaveLength(0);
        expect(syncs.markLoading).not.toHaveBeenCalled();
    });

    it('дочитка на входе — свой предел страниц: упёрлась — error, курсор НЕ сброшен', async () => {
        const changed = '2026-12-23T09:10:00+03:00';
        const { service, syncs, bitrix } = setup({
            tasks: rawTasks(20 * 50 + 1, () => ({ changedDate: changed })),
        });
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: false,
            entryPageCap: 20,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(bitrix.calls).toHaveLength(20);
        expect(syncs.write).toHaveBeenCalledWith(
            1n,
            {
                status: 'error',
                error: expect.stringContaining('дочитает фон') as unknown,
                rowsCount: 1000,
            },
            NOW,
        );
    });

    it('дочитка — тоже под защитой лимита времени метода (без ожидания): «повторить позже», без тревоги', async () => {
        const { service, bitrix } = setup({
            tasks: [rawTask(5, { changedDate: '2026-12-23T09:10:00+03:00' })],
        });
        bitrix.time = {
            operating: 400,
            operating_reset_at: NOW.getTime() / 1000 + 60,
        };
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: true,
            now,
        });
        expect(result.outcome).toBe('error');
        expect(result.reason).toContain('повторить позже');
        expect(error).not.toHaveBeenCalled();
    });

    it('после удачного прохода — работа тем же инстансом уже без замка; её сбой проход не роняет', async () => {
        const { service, bitrix, locks } = setup();
        const order: string[] = [];
        locks.release.mockImplementation(() => {
            order.push('release');
            return Promise.resolve();
        });
        const afterDone = jest.fn(
            (after: { bitrix: unknown; groupId: number }) => {
                order.push('after');
                expect(after.bitrix).toBe(bitrix);
                expect(after.groupId).toBe(GROUP);
                return Promise.reject(new Error('история не прочиталась'));
            },
        );
        const result = await service.run(DOMAIN, 'delta', {
            waitForLimit: true,
            afterDone,
            now,
        });
        expect(result.outcome).toBe('done');
        expect(order).toEqual(['release', 'after']);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining(
                'работа после прохода не удалась — история не прочиталась',
            ),
        );
    });
});
