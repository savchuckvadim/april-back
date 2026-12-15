import { ServiceUnavailableException } from '@nestjs/common';
import { EnumPortalAppCode } from '@lib/portal-lib/store/app-settings';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import { PlanFieldsReadError } from '../services/plan-fields.reader';
import {
    isSyncNeeded,
    PlanFieldsSyncService,
} from '../services/plan-fields-sync.service';
import type { PlanSyncState } from '../services/plan-state.repository';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SETTINGS_AT = new Date('2026-12-15T08:00:00.000Z');

const state = (overrides: Partial<PlanSyncState> = {}): PlanSyncState => ({
    importedAt: null,
    importNorms: 0,
    importUsers: 0,
    reconciledAt: null,
    reconciledSettingsAt: null,
    ...overrides,
});

const SYNCED = state({
    importedAt: '2026-12-01T00:00:00.000Z',
    reconciledAt: '2026-12-01T00:00:00.000Z',
    reconciledSettingsAt: SETTINGS_AT.toISOString(),
});

function makeService(
    options: {
        sync?: PlanSyncState;
        norms?: number;
        lock?: boolean;
        pages?: unknown[];
    } = {},
) {
    const call = jest.fn();
    for (const page of options.pages ?? [
        {
            result: [
                { ID: '25', [planIndicatorUfName(CALLS)]: '300' },
                { ID: '31', [planIndicatorUfName(CALLS)]: '' },
            ],
        },
    ]) {
        call.mockResolvedValueOnce(page);
    }
    const pbx = {
        init: jest.fn().mockResolvedValue({ bitrix: { api: { call } } }),
    };
    const locks = {
        acquire: jest
            .fn()
            .mockResolvedValue(
                options.lock === false ? null : { key: 'k', token: 't' },
            ),
        extend: jest.fn().mockResolvedValue(true),
        release: jest.fn().mockResolvedValue(undefined),
    };
    const config = {
        getConfig: jest.fn().mockResolvedValue({
            version: 1,
            indicators: [
                {
                    code: CALLS,
                    enabled: true,
                    customName: null,
                    periodType: PLAN_PERIOD_TYPE.quarter,
                },
            ],
        }),
    };
    const repository = {
        countNorms: jest.fn().mockResolvedValue(options.norms ?? 0),
        createNorms: jest.fn((_portal: bigint, drafts: unknown[]) =>
            Promise.resolve(drafts.length),
        ),
    };
    const states = {
        readSync: jest.fn().mockResolvedValue(options.sync ?? state()),
        writeSync: jest.fn().mockResolvedValue(undefined),
    };
    const cache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const appSettings = {
        listByPortal: jest
            .fn()
            .mockResolvedValue([
                { appCode: EnumPortalAppCode.kpiSales, updatedAt: SETTINGS_AT },
            ]),
    };
    const reconciler = {
        reconcile: jest.fn((run: { state: PlanSyncState }) =>
            Promise.resolve({ ...run.state, reconciledAt: 'now' }),
        ),
    };
    const service = new PlanFieldsSyncService(
        pbx as never,
        locks as never,
        config as never,
        repository as never,
        states as never,
        cache as never,
        appSettings as never,
        reconciler as never,
    );
    return { service, call, pbx, locks, repository, states, cache, reconciler };
}

describe('PlanFieldsSyncService — перенос и сверка полей', () => {
    it('сверено при тех же настройках — ни Битрикса, ни замка; второй вызов — из памяти', async () => {
        const mocks = makeService({ sync: SYNCED });

        await mocks.service.ensureSynced(DOMAIN, 7n);
        await mocks.service.ensureSynced(DOMAIN, 7n);

        expect(mocks.locks.acquire).not.toHaveBeenCalled();
        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.states.readSync).toHaveBeenCalledTimes(1);
    });

    it('первое включение: поля всех пользователей → нормы, состояние со стампом настроек, кэш сброшен, замок продлевается', async () => {
        const mocks = makeService();

        await mocks.service.ensureSynced(DOMAIN, 7n);

        expect(mocks.call).toHaveBeenCalledWith(
            'user.get',
            expect.objectContaining({ FILTER: {}, SORT: 'ID', ORDER: 'ASC' }),
        );
        expect(mocks.repository.createNorms.mock.calls[0][1]).toEqual([
            {
                userId: 25,
                code: CALLS,
                unit: 'month',
                value: 100,
                validFrom: '2000-01-01',
                createdBy: null,
            },
        ]);
        expect(mocks.states.writeSync).toHaveBeenCalledWith(
            7n,
            DOMAIN,
            expect.objectContaining({
                importNorms: 1,
                importUsers: 1,
                reconciledSettingsAt: SETTINGS_AT.toISOString(),
            }),
        );
        expect(mocks.locks.extend).toHaveBeenCalled();
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('настройки сохраняли после прошлой сверки (могли выключить и включить) — сверка, не перенос', async () => {
        const mocks = makeService({
            sync: {
                ...SYNCED,
                reconciledSettingsAt: '2026-12-10T00:00:00.000Z',
            },
        });

        await mocks.service.ensureSynced(DOMAIN, 7n);

        expect(mocks.reconciler.reconcile).toHaveBeenCalledWith(
            expect.objectContaining({ domain: DOMAIN, force: false }),
        );
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        expect(mocks.states.writeSync).toHaveBeenCalledWith(
            7n,
            DOMAIN,
            expect.objectContaining({
                reconciledSettingsAt: SETTINGS_AT.toISOString(),
            }),
        );
    });

    it('ручка import-legacy — принудительная сверка даже при тех же настройках', async () => {
        const mocks = makeService({ sync: SYNCED });

        await mocks.service.forceSync(DOMAIN, 7n, 447);

        expect(mocks.reconciler.reconcile).toHaveBeenCalledWith(
            expect.objectContaining({ force: true, editorUserId: 447 }),
        );
    });

    it('нормы есть, состояния нет — отметка без повторного переноса', async () => {
        const mocks = makeService({ norms: 5 });

        await mocks.service.ensureSynced(DOMAIN, 7n);

        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        expect(mocks.states.writeSync).toHaveBeenCalled();
    });

    it('обход user.get остановился (страница без новых ID) — сбой, отметки нет', async () => {
        const row = { ID: '25', [planIndicatorUfName(CALLS)]: '300' };
        const mocks = makeService({
            pages: [
                { result: [row], next: 50 },
                { result: [row], next: 100 },
            ],
        });

        await expect(
            mocks.service.ensureSynced(DOMAIN, 7n),
        ).rejects.toBeInstanceOf(PlanFieldsReadError);
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        expect(mocks.states.writeSync).not.toHaveBeenCalled();
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('переносит другой процесс — ждём его; не закончил за 30 секунд — 503', async () => {
        jest.useFakeTimers();
        const mocks = makeService({ lock: false });

        const pending = mocks.service.ensureSynced(DOMAIN, 7n);
        const assertion = expect(pending).rejects.toBeInstanceOf(
            ServiceUnavailableException,
        );
        await jest.advanceTimersByTimeAsync(31_000);

        await assertion;
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        jest.useRealTimers();
    });

    it('сверка нужна: переноса не было или стамп настроек другой', () => {
        expect(isSyncNeeded(state(), 'x')).toBe(true);
        expect(isSyncNeeded(SYNCED, SETTINGS_AT.toISOString())).toBe(false);
        expect(isSyncNeeded(SYNCED, '2026-12-16T00:00:00.000Z')).toBe(true);
    });
});
