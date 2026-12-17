import { ServiceUnavailableException } from '@nestjs/common';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import { PlanFieldsReadError } from '../services/plan-fields.reader';
import { PlanFieldsSyncService } from '../services/plan-fields-sync.service';
import { PlanLockLostError } from '../services/plan-lock.service';
import type { PlanSyncState } from '../services/plan-state.repository';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;

const state = (overrides: Partial<PlanSyncState> = {}): PlanSyncState => ({
    importedAt: null,
    importNorms: 0,
    importUsers: 0,
    ...overrides,
});

const IMPORTED = state({ importedAt: '2026-12-01T00:00:00.000Z' });

function makeService(
    options: {
        sync?: PlanSyncState;
        norms?: number;
        lock?: boolean;
        extend?: boolean;
        pages?: unknown[];
        /** Сотрудники отделов продаж; null — структура не прочиталась. */
        sales?: number[] | null;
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
        extendOrFail: jest.fn(() =>
            options.extend === false
                ? Promise.reject(new PlanLockLostError('k'))
                : Promise.resolve(),
        ),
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
    const journal = { clear: jest.fn().mockResolvedValue(2) };
    const roster = {
        salesUserIdsOrNull: jest
            .fn()
            .mockResolvedValue(
                options.sales === undefined ? [25, 31] : options.sales,
            ),
    };
    const service = new PlanFieldsSyncService(
        pbx as never,
        locks as never,
        config as never,
        repository as never,
        states as never,
        cache as never,
        journal as never,
        roster as never,
    );
    return {
        service,
        call,
        pbx,
        locks,
        repository,
        states,
        cache,
        journal,
        roster,
    };
}

describe('PlanFieldsSyncService — первый перенос полей', () => {
    it('перенос уже был — ни Битрикса, ни замка; отметка читается из базы каждый раз (памяти в процессе нет)', async () => {
        const mocks = makeService({ sync: IMPORTED });

        await mocks.service.ensureSynced(DOMAIN, 7n);
        await mocks.service.ensureSynced(DOMAIN, 7n);

        expect(mocks.locks.acquire).not.toHaveBeenCalled();
        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.states.readSync).toHaveBeenCalledTimes(2);
    });

    it('отметку сняли (другой процесс, сохранение без норм) — следующий вызов этого процесса переносит заново', async () => {
        const mocks = makeService({ sync: IMPORTED });
        await mocks.service.ensureSynced(DOMAIN, 7n);

        mocks.states.readSync.mockResolvedValue(state());
        await mocks.service.ensureSynced(DOMAIN, 7n);

        expect(mocks.repository.createNorms).toHaveBeenCalledTimes(1);
    });

    it('первое включение: поля всех пользователей → личные нормы, отметка, кэш сброшен, замок продлевается на странице', async () => {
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
        expect(mocks.states.writeSync).toHaveBeenCalledWith(7n, DOMAIN, {
            importedAt: expect.any(String) as unknown,
            importNorms: 1,
            importUsers: 1,
        });
        expect(mocks.locks.extendOrFail).toHaveBeenCalled();
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('продление замка не удалось — перенос прерывается: ни норм, ни отметки', async () => {
        const mocks = makeService({ extend: false });

        await expect(
            mocks.service.ensureSynced(DOMAIN, 7n),
        ).rejects.toBeInstanceOf(PlanLockLostError);
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        expect(mocks.states.writeSync).not.toHaveBeenCalled();
        expect(mocks.locks.release).toHaveBeenCalled();
    });

    it('нормы есть, отметки нет — отметка без повторного переноса', async () => {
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

    it('import-legacy: нормы уже есть — «уже перенесено», ничего не меняется', async () => {
        const mocks = makeService({ sync: IMPORTED, norms: 3 });

        const outcome = await mocks.service.importLegacy(DOMAIN, 7n, 447);

        expect(outcome).toEqual({ state: IMPORTED, alreadyImported: true });
        expect(mocks.locks.acquire).not.toHaveBeenCalled();
        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        expect(mocks.states.writeSync).not.toHaveBeenCalled();
    });

    it('import-legacy: норм нет — перенос, даже если отметка стоит (поля тогда были пустыми); автор — из сессии', async () => {
        const mocks = makeService({ sync: IMPORTED });

        const outcome = await mocks.service.importLegacy(DOMAIN, 7n, 447);

        expect(outcome.alreadyImported).toBe(false);
        expect(outcome.state.importNorms).toBe(1);
        expect(mocks.repository.createNorms.mock.calls[0][1]).toEqual([
            expect.objectContaining({ userId: 25, createdBy: 447 }),
        ]);
    });

    it('у всех активных сотрудников продаж одно значение — одна норма «для всех» «всегда» вместо личных; у уволенного с другим значением — своя личная, с тем же — нет', async () => {
        const uf = planIndicatorUfName(CALLS);
        const mocks = makeService({
            sales: [25, 31, 40],
            pages: [
                {
                    result: [
                        { ID: '25', ACTIVE: 'Y', [uf]: '300' },
                        { ID: '31', ACTIVE: 'Y', [uf]: '300' },
                        { ID: '40', ACTIVE: 'Y', [uf]: '300' },
                        { ID: '90', ACTIVE: 'N', [uf]: '600' },
                        { ID: '91', ACTIVE: 'N', [uf]: '300' },
                    ],
                },
            ],
        });

        await mocks.service.ensureSynced(DOMAIN, 7n);

        expect(mocks.roster.salesUserIdsOrNull).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.repository.createNorms.mock.calls[0][1]).toEqual([
            {
                userId: null,
                code: CALLS,
                unit: 'month',
                value: 100,
                validFrom: '2000-01-01',
                createdBy: null,
            },
            expect.objectContaining({ userId: 90, value: 200 }),
        ]);
        expect(mocks.states.writeSync).toHaveBeenCalledWith(7n, DOMAIN, {
            importedAt: expect.any(String) as unknown,
            importNorms: 2,
            importUsers: 5,
        });
    });

    it('у одного из сотрудников продаж поле пустое — только личные, как раньше (пустому чужая норма не достаётся)', async () => {
        const uf = planIndicatorUfName(CALLS);
        const mocks = makeService({
            sales: [25, 31, 40],
            pages: [
                {
                    result: [
                        { ID: '25', ACTIVE: 'Y', [uf]: '300' },
                        { ID: '31', ACTIVE: 'Y', [uf]: '300' },
                        { ID: '40', ACTIVE: 'Y', [uf]: '' },
                    ],
                },
            ],
        });

        await mocks.service.ensureSynced(DOMAIN, 7n);

        const drafts = mocks.repository.createNorms.mock.calls[0][1] as {
            userId: number | null;
        }[];
        expect(drafts.map(draft => draft.userId)).toEqual([25, 31]);
    });

    it('неактивный в структуре продаж в проверку «у всех одно» не входит; структура не прочиталась — только личные', async () => {
        const uf = planIndicatorUfName(CALLS);
        const page = {
            result: [
                { ID: '25', ACTIVE: 'Y', [uf]: '300' },
                { ID: '31', ACTIVE: 'Y', [uf]: '300' },
                { ID: '40', ACTIVE: 'N', [uf]: '600' },
            ],
        };
        const inactive = makeService({ sales: [25, 31, 40], pages: [page] });
        await inactive.service.ensureSynced(DOMAIN, 7n);
        expect(
            (
                inactive.repository.createNorms.mock.calls[0][1] as {
                    userId: number | null;
                }[]
            ).map(draft => draft.userId),
        ).toEqual([null, 40]);

        const unknown = makeService({ sales: null, pages: [page] });
        await unknown.service.ensureSynced(DOMAIN, 7n);
        expect(
            (
                unknown.repository.createNorms.mock.calls[0][1] as {
                    userId: number | null;
                }[]
            ).map(draft => draft.userId),
        ).toEqual([25, 31, 40]);
    });

    it('сброс отметки (сохранение полей при выключенной настройке без норм): была — снимается; не было — ничего; ждущие строки журнала очищаются всегда', async () => {
        const imported = makeService({ sync: IMPORTED });
        await imported.service.resetImportMark(DOMAIN, 7n);
        expect(imported.states.writeSync).toHaveBeenCalledWith(7n, DOMAIN, {
            importedAt: null,
            importNorms: 0,
            importUsers: 0,
        });
        expect(imported.journal.clear).toHaveBeenCalledWith(7n);

        const never = makeService();
        await never.service.resetImportMark(DOMAIN, 7n);
        expect(never.states.writeSync).not.toHaveBeenCalled();
        expect(never.journal.clear).toHaveBeenCalledWith(7n);
    });
});
