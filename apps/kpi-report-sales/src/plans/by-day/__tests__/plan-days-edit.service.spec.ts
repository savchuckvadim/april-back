import {
    ConflictException,
    ForbiddenException,
    NotFoundException,
} from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import {
    PLAN_PORTAL_PERIMETER,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { PlanDaysEditService } from '../services/plan-days-edit.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const TODAY = '2026-12-15';
const ALL = PLAN_PORTAL_PERIMETER;
/** Руководитель одного из двух ОП: свой — только 31. */
const OP_ONLY_31: PlanPerimeter = { userIds: new Set([31]), allSales: false };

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
        createNormVersions: jest.fn(
            (_p: bigint, drafts: Record<string, unknown>[]) =>
                Promise.resolve(
                    drafts.map((draft, index) =>
                        normRecord({ ...draft, id: `new-${index}` }),
                    ),
                ),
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
            .fn<Promise<boolean>, [string, string]>()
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
            mocks.service.addNorms(DOMAIN, {
                editorUserId: 447,
                targets: [25],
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
        expect(mocks.repository.createNormVersions).not.toHaveBeenCalled();
        expect(mocks.repository.upsertDay).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('assertEnabled: выключено — 409 (контроллер зовёт до проверки права)', async () => {
        await expect(
            makeService({ enabled: false }).service.assertEnabled(DOMAIN),
        ).rejects.toBeInstanceOf(ConflictException);
        await expect(
            makeService().service.assertEnabled(DOMAIN),
        ).resolves.toBeUndefined();
    });

    it('личная норма в текущем месяце: перенос и журнал, запись с автором сессии, сброс кэша, зеркало портала в очередь', async () => {
        const mocks = makeService();

        const result = await mocks.service.addNorms(DOMAIN, {
            editorUserId: 447,
            targets: [25],
            code: CALLS,
            unit: 'week',
            value: 50,
            validFrom: '2026-12-01',
        });

        expect(mocks.periods.portalReady).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.repository.createNormVersions.mock.calls[0][1]).toEqual([
            {
                userId: 25,
                code: CALLS,
                unit: 'week',
                value: 50,
                validFrom: '2026-12-01',
                createdBy: 447,
            },
        ]);
        expect(result.record).toHaveLength(1);
        expect(mocks.cache.invalidate).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.mirrors.enqueue).toHaveBeenCalledWith(DOMAIN, 'edit');
        expect(result.mirrorQueued).toBe(true);
    });

    it('норма до конца текущего года — зеркало (может задеть квартал или год); со следующего года — без зеркала', async () => {
        const mocks = makeService();

        await mocks.service.addNorms(DOMAIN, {
            editorUserId: 447,
            targets: [null],
            code: CALLS,
            unit: 'day',
            value: 5,
            validFrom: '2026-12-31',
        });
        expect(mocks.mirrors.enqueue).toHaveBeenLastCalledWith(DOMAIN, 'edit');

        mocks.mirrors.enqueue.mockClear();
        const later = await mocks.service.addNorms(DOMAIN, {
            editorUserId: 447,
            targets: [null],
            code: CALLS,
            unit: 'day',
            value: 5,
            validFrom: '2027-01-01',
        });
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
        expect(later.mirrorQueued).toBe(false);
    });

    it('норма списку сотрудников: все версии одной записью (одна транзакция), перенос, сброс кэша и зеркало — по одному разу; записи в порядке списка', async () => {
        const mocks = makeService();

        const result = await mocks.service.addNorms(DOMAIN, {
            editorUserId: 447,
            targets: [31, 25, 40],
            code: CALLS,
            unit: 'month',
            value: 80,
            validFrom: '2026-12-01',
        });

        expect(mocks.periods.portalReady).toHaveBeenCalledTimes(1);
        expect(mocks.repository.createNormVersions).toHaveBeenCalledTimes(1);
        const [portalId, drafts] =
            mocks.repository.createNormVersions.mock.calls[0];
        expect(portalId).toBe(7n);
        expect(drafts).toEqual(
            [31, 25, 40].map(userId => ({
                userId,
                code: CALLS,
                unit: 'month',
                value: 80,
                validFrom: '2026-12-01',
                createdBy: 447,
            })),
        );
        expect(result.record.map(norm => norm.userId)).toEqual([31, 25, 40]);
        expect(mocks.cache.invalidate).toHaveBeenCalledTimes(1);
        expect(mocks.mirrors.enqueue).toHaveBeenCalledTimes(1);
        expect(mocks.mirrors.enqueue).toHaveBeenCalledWith(DOMAIN, 'edit');
        expect(result.mirrorQueued).toBe(true);
    });

    it('сбой записи списка (транзакция откатилась) — ошибка наружу, ни кэша, ни зеркала', async () => {
        const mocks = makeService();
        mocks.repository.createNormVersions.mockRejectedValueOnce(
            new Error('Deadlock found when trying to get lock'),
        );

        await expect(
            mocks.service.addNorms(DOMAIN, {
                editorUserId: 447,
                targets: [25, 31],
                code: CALLS,
                unit: 'month',
                value: 80,
                validFrom: '2026-12-01',
            }),
        ).rejects.toThrow('Deadlock');

        expect(mocks.cache.invalidate).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('удаление: только будущая версия; действующая и прошлая — 409, нет — 404', async () => {
        const future = makeService();
        await future.service.deleteNorm(DOMAIN, 'n1', ALL);
        expect(future.repository.deleteNorm).toHaveBeenCalledWith(7n, 'n1');
        expect(future.mirrors.enqueue).toHaveBeenCalled();

        const today = makeService({ norm: normRecord({ validFrom: TODAY }) });
        await expect(
            today.service.deleteNorm(DOMAIN, 'n1', ALL),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(today.repository.deleteNorm).not.toHaveBeenCalled();

        const past = makeService({
            norm: normRecord({ validFrom: '2000-01-01' }),
        });
        await expect(
            past.service.deleteNorm(DOMAIN, 'n1', ALL),
        ).rejects.toBeInstanceOf(ConflictException);

        const missing = makeService({ norm: null });
        await expect(
            missing.service.deleteNorm(DOMAIN, 'x', ALL),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('удаление вне периметра: личная норма чужого сотрудника и норма «для всех» у руководителя одного из ОП — 403, ничего не удалено', async () => {
        const foreign = makeService();
        await expect(
            foreign.service.deleteNorm(DOMAIN, 'n1', OP_ONLY_31),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(foreign.repository.deleteNorm).not.toHaveBeenCalled();

        const common = makeService({ norm: normRecord({ userId: null }) });
        await expect(
            common.service.deleteNorm(DOMAIN, 'n1', OP_ONLY_31),
        ).rejects.toThrow('Норму «для всех»');
        expect(common.repository.deleteNorm).not.toHaveBeenCalled();

        const own = makeService({ norm: normRecord({ userId: 31 }) });
        await own.service.deleteNorm(DOMAIN, 'n1', OP_ONLY_31);
        expect(own.repository.deleteNorm).toHaveBeenCalledWith(7n, 'n1');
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
