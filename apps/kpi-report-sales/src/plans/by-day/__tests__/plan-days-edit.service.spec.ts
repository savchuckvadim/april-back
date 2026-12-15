import { ConflictException, NotFoundException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PlanDaysEditService } from '../services/plan-days-edit.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const SALES = PLAN_INDICATOR_CODES.sales_count;
const TODAY = '2026-12-15';
const MONTH = { key: 'm:2026-12', from: '2026-12-01', to: '2026-12-31' };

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
        today: jest.fn().mockReturnValue(TODAY),
    };
    const repository = {
        requirePortalId: jest.fn().mockResolvedValue(7n),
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
    const legacyImport = { ensureImported: jest.fn().mockResolvedValue(null) };
    const mirrors = {
        currentMonth: jest.fn().mockReturnValue(MONTH),
        mirror: jest
            .fn<Promise<number>, [string, unknown, readonly string[]]>()
            .mockResolvedValue(1),
    };
    const service = new PlanDaysEditService(
        periods as never,
        repository as never,
        cache as never,
        legacyImport as never,
        mirrors as never,
    );
    return { service, periods, repository, cache, legacyImport, mirrors };
}

const editor = { editorUserId: 1 };

describe('PlanDaysEditService', () => {
    it('выключено — 409, в базу и поля ничего не пишется', async () => {
        const mocks = makeService({ enabled: false });

        await expect(
            mocks.service.addNorm(DOMAIN, {
                ...editor,
                userId: 25,
                code: CALLS,
                unit: 'month',
                value: 100,
                validFrom: '2026-12-01',
            }),
        ).rejects.toBeInstanceOf(ConflictException);
        await expect(
            mocks.service.saveDay(DOMAIN, {
                ...editor,
                userId: 25,
                day: '2026-12-11',
                share: 0,
                reason: 'sick',
                comment: null,
            }),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(mocks.repository.createNorm).not.toHaveBeenCalled();
        expect(mocks.repository.upsertDay).not.toHaveBeenCalled();
        expect(mocks.legacyImport.ensureImported).not.toHaveBeenCalled();
        expect(mocks.mirrors.mirror).not.toHaveBeenCalled();
    });

    it('личная норма с датой в текущем месяце: перенос, запись, сброс кэша, зеркало сотрудника', async () => {
        const mocks = makeService();

        const result = await mocks.service.addNorm(DOMAIN, {
            ...editor,
            userId: 25,
            code: CALLS,
            unit: 'week',
            value: 50,
            validFrom: '2026-12-01',
        });

        expect(mocks.legacyImport.ensureImported).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            1,
        );
        expect(mocks.repository.createNorm.mock.calls[0][1]).toEqual({
            userId: 25,
            code: CALLS,
            unit: 'week',
            value: 50,
            validFrom: '2026-12-01',
            createdBy: 1,
        });
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.mirrors.mirror).toHaveBeenCalledWith(
            DOMAIN,
            { userIds: [25] },
            [CALLS],
        );
        expect(result.mirroredUsers).toBe(1);
    });

    it('норма «для всех» — зеркало по ростеру; норма со следующего месяца — без зеркала', async () => {
        const mocks = makeService();

        await mocks.service.addNorm(DOMAIN, {
            ...editor,
            userId: null,
            code: CALLS,
            unit: 'day',
            value: 5,
            validFrom: '2026-12-10',
        });
        expect(mocks.mirrors.mirror).toHaveBeenLastCalledWith(
            DOMAIN,
            { roster: true },
            [CALLS],
        );

        mocks.mirrors.mirror.mockClear();
        const later = await mocks.service.addNorm(DOMAIN, {
            ...editor,
            userId: null,
            code: CALLS,
            unit: 'day',
            value: 5,
            validFrom: '2027-01-01',
        });
        expect(mocks.mirrors.mirror).not.toHaveBeenCalled();
        expect(later.mirroredUsers).toBe(0);
        expect(mocks.cache.invalidate).toHaveBeenCalledTimes(2);
    });

    it('удаление: только будущая версия; действующая и прошлая — 409, нет — 404', async () => {
        const future = makeService();
        await future.service.deleteNorm(DOMAIN, 'n1', 1);
        expect(future.repository.deleteNorm).toHaveBeenCalledWith(7n, 'n1');
        expect(future.mirrors.mirror).toHaveBeenCalled();

        const today = makeService({ norm: normRecord({ validFrom: TODAY }) });
        await expect(
            today.service.deleteNorm(DOMAIN, 'n1', 1),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(today.repository.deleteNorm).not.toHaveBeenCalled();

        const past = makeService({
            norm: normRecord({ validFrom: '2000-01-01' }),
        });
        await expect(
            past.service.deleteNorm(DOMAIN, 'n1', 1),
        ).rejects.toBeInstanceOf(ConflictException);

        const missing = makeService({ norm: null });
        await expect(
            missing.service.deleteNorm(DOMAIN, 'x', 1),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('день прошлого (задним числом) в текущем месяце — запись и зеркало показателей, зависящих от доли', async () => {
        const mocks = makeService();

        await mocks.service.saveDay(DOMAIN, {
            ...editor,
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
            updatedBy: 1,
        });
        const codes = mocks.mirrors.mirror.mock.calls[0][2];
        expect(codes).toContain(CALLS);
        expect(codes).not.toContain(SALES);
    });

    it('день прошлого месяца — запись без зеркала', async () => {
        const mocks = makeService();

        const result = await mocks.service.saveDay(DOMAIN, {
            ...editor,
            userId: 25,
            day: '2026-11-11',
            share: 0,
            reason: 'sick',
            comment: null,
        });

        expect(mocks.repository.upsertDay).toHaveBeenCalled();
        expect(mocks.cache.invalidate).toHaveBeenCalled();
        expect(mocks.mirrors.mirror).not.toHaveBeenCalled();
        expect(result.mirroredUsers).toBe(0);
    });

    it('правка и её снятие — зеркало только этого показателя', async () => {
        const mocks = makeService();

        await mocks.service.saveOverride(DOMAIN, {
            ...editor,
            userId: 25,
            day: '2026-12-16',
            code: CALLS,
            value: 3,
            comment: null,
        });
        const removed = await mocks.service.deleteOverride(DOMAIN, {
            ...editor,
            userId: 25,
            day: '2026-12-16',
            code: CALLS,
        });

        expect(removed.record).toBe(true);
        expect(mocks.mirrors.mirror).toHaveBeenNthCalledWith(
            1,
            DOMAIN,
            { userIds: [25] },
            [CALLS],
        );
        expect(mocks.mirrors.mirror).toHaveBeenCalledTimes(2);
    });
});
