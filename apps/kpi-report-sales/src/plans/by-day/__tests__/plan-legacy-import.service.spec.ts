import { ServiceUnavailableException } from '@nestjs/common';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import { PlanLegacyImportService } from '../services/plan-legacy-import.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const MARK = { importedAt: '2026-12-15T00:00:00.000Z', norms: 3, users: 2 };

function makeService(
    options: {
        mark?: typeof MARK | null;
        norms?: number;
        lock?: 'OK' | null;
        pages?: Record<string, unknown>;
    } = {},
) {
    const call = jest.fn().mockResolvedValueOnce(
        options.pages ?? {
            result: [
                { ID: '25', [planIndicatorUfName(CALLS)]: '300' },
                { ID: '31', [planIndicatorUfName(CALLS)]: '' },
            ],
        },
    );
    const pbx = {
        init: jest.fn().mockResolvedValue({ bitrix: { api: { call } } }),
    };
    const client = {
        set: jest
            .fn()
            .mockResolvedValue(
                options.lock === undefined ? 'OK' : options.lock,
            ),
        eval: jest.fn().mockResolvedValue(1),
    };
    const redis = { getClient: () => client };
    const config = {
        getByDayImport: jest.fn().mockResolvedValue(options.mark ?? null),
        markByDayImport: jest.fn().mockResolvedValue(undefined),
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
    const cache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const service = new PlanLegacyImportService(
        pbx as never,
        redis as never,
        config as never,
        repository as never,
        cache as never,
    );
    return { service, pbx, call, client, config, repository, cache };
}

describe('PlanLegacyImportService — разовый перенос полей в нормы', () => {
    it('отметка есть — Битрикс не читается, нормы не создаются; второй вызов — из памяти', async () => {
        const mocks = makeService({ mark: MARK });

        await expect(mocks.service.ensureImported(DOMAIN, 7n)).resolves.toBe(
            MARK,
        );
        await mocks.service.ensureImported(DOMAIN, 7n);

        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        expect(mocks.config.getByDayImport).toHaveBeenCalledTimes(1);
    });

    it('первое обращение: поля всех пользователей → месячные нормы по ставке конфига, отметка, сброс кэша', async () => {
        const mocks = makeService();

        const mark = await mocks.service.ensureImported(DOMAIN, 7n, 1);

        expect(mocks.call).toHaveBeenCalledWith(
            'user.get',
            expect.objectContaining({ FILTER: {}, SORT: 'ID', ORDER: 'ASC' }),
        );
        const drafts = mocks.repository.createNorms.mock.calls[0][1];
        expect(drafts).toEqual([
            {
                userId: 25,
                code: CALLS,
                unit: 'month',
                value: 100,
                validFrom: '2000-01-01',
                createdBy: 1,
            },
        ]);
        expect(mark).toMatchObject({ norms: 1, users: 1 });
        expect(mocks.config.markByDayImport).toHaveBeenCalledWith(DOMAIN, mark);
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.client.eval).toHaveBeenCalled();
    });

    it('нормы есть, отметки нет — отметка восстанавливается без повторного переноса', async () => {
        const mocks = makeService({ norms: 5 });

        await mocks.service.ensureImported(DOMAIN, 7n);

        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        expect(mocks.config.markByDayImport).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ norms: 0, users: 0 }),
        );
    });

    it('переносит другой процесс — ждём его отметку, сами не переносим', async () => {
        jest.useFakeTimers();
        const mocks = makeService({ lock: null });
        mocks.config.getByDayImport
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(MARK);

        const pending = mocks.service.ensureImported(DOMAIN, 7n);
        await jest.advanceTimersByTimeAsync(1000);

        await expect(pending).resolves.toBe(MARK);
        expect(mocks.repository.createNorms).not.toHaveBeenCalled();
        jest.useRealTimers();
    });

    it('чужой перенос не закончился за 30 секунд — 503', async () => {
        jest.useFakeTimers();
        const mocks = makeService({ lock: null });

        const pending = mocks.service.ensureImported(DOMAIN, 7n);
        const assertion = expect(pending).rejects.toBeInstanceOf(
            ServiceUnavailableException,
        );
        await jest.advanceTimersByTimeAsync(31_000);

        await assertion;
        jest.useRealTimers();
    });
});
