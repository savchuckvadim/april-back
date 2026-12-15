import { ConflictException, NotFoundException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PlanDaysEditService } from '../services/plan-days-edit.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const TODAY = '2026-12-15';

const normRecord = (overrides: Record<string, unknown> = {}) => ({
    id: 'n1',
    userId: 25,
    code: CALLS,
    unit: 'month',
    value: 100,
    validFrom: '2026-12-20',
    createdAt: 1,
    createdBy: 1,
    ...overrides,
});

function makeService(options: { enabled?: boolean; norm?: unknown } = {}) {
    const periods = {
        enabled: jest.fn().mockResolvedValue(options.enabled ?? true),
        portalReady: jest.fn().mockResolvedValue(7n),
        today: jest.fn().mockReturnValue(TODAY),
    };
    const repository = {
        createNorm: jest.fn((_p: bigint, draft: Record<string, unknown>) =>
            Promise.resolve(normRecord({ ...draft, id: 'new' })),
        ),
        findNorm: jest
            .fn()
            .mockResolvedValue(
                options.norm === undefined ? normRecord() : options.norm,
            ),
        deleteNorm: jest.fn().mockResolvedValue(true),
        upsertDay: jest.fn((_p: bigint, write: Record<string, unknown>) =>
            Promise.resolve({ ...write, updatedAt: null }),
        ),
        upsertOverride: jest.fn((_p: bigint, write: Record<string, unknown>) =>
            Promise.resolve({ ...write, updatedAt: null }),
        ),
        deleteOverride: jest.fn().mockResolvedValue(true),
    };
    const cache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const mirrors = {
        enqueue: jest
            .fn<
                Promise<boolean>,
                [string, string, readonly number[] | null, readonly string[]]
            >()
            .mockResolvedValue(true),
    };
    const service = new PlanDaysEditService(
        periods as never,
        repository as never,
        cache as never,
        mirrors as never,
    );
    return { service, periods, repository, cache, mirrors };
}

describe('PlanDaysEditService', () => {
    it('выключено — 409, в базу и поля ничего не пишется', async () => {
        const mocks = makeService({ enabled: false });

        await expect(
            mocks.service.addNorm(DOMAIN, {
                editorUserId: 447,
                userId: 25,
                code: CALLS,
                unit: 'month',
                value: 100,
                validFrom: '2026-12-01',
            }),
        ).rejects.toBeInstanceOf(ConflictException);
        await expect(
            mocks.service.saveDay(DOMAIN, {
                editorUserId: 447,
                userId: 25,
                day: '2026-12-11',
                share: 0,
                reason: 'sick',
                comment: null,
            }),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(mocks.periods.portalReady).not.toHaveBeenCalled();
        expect(mocks.repository.createNorm).not.toHaveBeenCalled();
        expect(mocks.repository.upsertDay).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('личная норма в текущем месяце: перенос/сверка, запись с автором сессии, сброс кэша, зеркало сотрудника в очередь', async () => {
        const mocks = makeService();

        const result = await mocks.service.addNorm(DOMAIN, {
            editorUserId: 447,
            userId: 25,
            code: CALLS,
            unit: 'week',
            value: 50,
            validFrom: '2026-12-01',
        });

        expect(mocks.periods.portalReady).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.repository.createNorm.mock.calls[0][1]).toEqual({
            userId: 25,
            code: CALLS,
            unit: 'week',
            value: 50,
            validFrom: '2026-12-01',
            createdBy: 447,
        });
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.mirrors.enqueue).toHaveBeenCalledWith(
            DOMAIN,
            'edit',
            [25],
            [CALLS],
        );
        expect(result.mirrorQueued).toBe(true);
    });

    it('норма «для всех» — зеркало ростера; норма со следующего месяца — без зеркала', async () => {
        const mocks = makeService();

        await mocks.service.addNorm(DOMAIN, {
            editorUserId: 447,
            userId: null,
            code: CALLS,
            unit: 'day',
            value: 5,
            validFrom: '2026-12-10',
        });
        expect(mocks.mirrors.enqueue).toHaveBeenLastCalledWith(
            DOMAIN,
            'edit',
            null,
            [CALLS],
        );

        mocks.mirrors.enqueue.mockClear();
        const later = await mocks.service.addNorm(DOMAIN, {
            editorUserId: 447,
            userId: null,
            code: CALLS,
            unit: 'day',
            value: 5,
            validFrom: '2027-01-01',
        });
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
        expect(later.mirrorQueued).toBe(false);
    });

    it('удаление: только будущая версия; действующая и прошлая — 409, нет — 404', async () => {
        const future = makeService();
        await future.service.deleteNorm(DOMAIN, 'n1');
        expect(future.repository.deleteNorm).toHaveBeenCalledWith(7n, 'n1');
        expect(future.mirrors.enqueue).toHaveBeenCalled();

        const today = makeService({ norm: normRecord({ validFrom: TODAY }) });
        await expect(
            today.service.deleteNorm(DOMAIN, 'n1'),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(today.repository.deleteNorm).not.toHaveBeenCalled();

        const past = makeService({
            norm: normRecord({ validFrom: '2000-01-01' }),
        });
        await expect(
            past.service.deleteNorm(DOMAIN, 'n1'),
        ).rejects.toBeInstanceOf(ConflictException);

        const missing = makeService({ norm: null });
        await expect(
            missing.service.deleteNorm(DOMAIN, 'x'),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('отметка дня задним числом — запись с автором и сброс кэша; в поля не уходит (зеркало только по нормам)', async () => {
        const mocks = makeService();

        const result = await mocks.service.saveDay(DOMAIN, {
            editorUserId: 447,
            userId: 25,
            day: '2026-12-11',
            share: 0.5,
            reason: 'training',
            comment: 'Полдня обучения',
        });

        expect(mocks.repository.upsertDay.mock.calls[0][1]).toEqual({
            userId: 25,
            day: '2026-12-11',
            share: 0.5,
            reason: 'training',
            comment: 'Полдня обучения',
            updatedBy: 447,
        });
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
        expect(result.mirrorQueued).toBe(false);
    });

    it('правка числа и её снятие — запись и сброс кэша, без зеркала', async () => {
        const mocks = makeService();

        await mocks.service.saveOverride(DOMAIN, {
            editorUserId: 447,
            userId: 25,
            day: '2026-12-16',
            code: CALLS,
            value: 3,
            comment: null,
        });
        const removed = await mocks.service.deleteOverride(DOMAIN, {
            userId: 25,
            day: '2026-12-16',
            code: CALLS,
        });

        expect(removed.record).toBe(true);
        expect(mocks.repository.upsertOverride.mock.calls[0][1]).toEqual(
            expect.objectContaining({ updatedBy: 447, value: 3 }),
        );
        expect(mocks.cache.invalidate).toHaveBeenCalledTimes(2);
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });
});
