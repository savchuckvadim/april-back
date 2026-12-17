import { ConflictException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import {
    PLAN_PORTAL_PERIMETER,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import { PLAN_COMMON_NORM_STALE_MESSAGE } from '../constants/plan-norm-common.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import type {
    PlanCommonNormApplyInput,
    PlanNormChange,
} from '../domain/plan-norm-common-apply.util';
import { PlanDaysEditService } from '../services/plan-days-edit.service';
import { PlanNormCommonService } from '../services/plan-norm-common.service';

/*
 * Одна норма для всех с исключениями: предпросмотр без записи и
 * применение одной транзакцией — сверка с предпросмотром по нормам из
 * транзакции, общая, исключения и удаление будущих одним changeNorms;
 * кэш и зеркало — один раз. Сервис правок — настоящий; база (с
 * транзакцией в памяти), кэш и очередь — заглушки.
 */

const DOMAIN = 'alfacentr.bitrix24.ru';
const PRESENTATIONS = PLAN_INDICATOR_CODES.presentations_done;
const TODAY = '2026-12-17';
const PERIMETER: PlanPerimeter = PLAN_PORTAL_PERIMETER;

const record = (overrides: Partial<PlanNormRecord>): PlanNormRecord => ({
    id: 'n',
    userId: null,
    code: PRESENTATIONS,
    unit: 'month',
    value: 30,
    validFrom: PLAN_NORMS_BEGINNING,
    createdAt: 1,
    createdBy: null,
    ...overrides,
});

const initialNorms = (): PlanNormRecord[] => [
    record({ id: 'elena', userId: 25 }),
    record({ id: 'aida', userId: 31, value: 20 }),
    record({ id: 'aida-future', userId: 31, validFrom: '2027-02-01' }),
    record({ id: 'fired', userId: 90 }),
];

function makeService(sales: number[] | null = [25, 31, 40]) {
    const stored = initialNorms();
    const periods = {
        enabled: jest.fn().mockResolvedValue(true),
        portalReady: jest.fn().mockResolvedValue(7n),
        today: jest.fn().mockReturnValue(TODAY),
    };
    const repository = {
        listNorms: jest.fn(() => Promise.resolve([...stored])),
    };
    // Транзакция в памяти: решение — по нормам «в базе» в момент записи.
    const changes = {
        changeNorms: jest.fn(
            (
                _portalId: bigint,
                _code: string,
                change: (norms: readonly PlanNormRecord[]) => PlanNormChange,
            ) => {
                const { drafts, deleteIds } = change([...stored]);
                const deleted = stored.filter(norm =>
                    deleteIds.includes(norm.id),
                );
                const created = drafts.map((draft, index) =>
                    record({ ...draft, id: `new-${index}`, createdAt: 9 }),
                );
                const kept = stored.filter(
                    norm => !deleteIds.includes(norm.id),
                );
                stored.splice(0, stored.length, ...kept, ...created);
                return Promise.resolve({ created, deleted });
            },
        ),
    };
    const cache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const mirrors = { enqueue: jest.fn().mockResolvedValue(true) };
    const edits = new PlanDaysEditService(
        periods as never,
        repository as never,
        cache as never,
        mirrors as never,
    );
    const queries = {
        normDtos: jest.fn((_domain: string, records: PlanNormRecord[]) =>
            Promise.resolve(
                records.map(item => ({ id: item.id, userId: item.userId })),
            ),
        ),
    };
    const roster = { salesUserIdsOrNull: jest.fn().mockResolvedValue(sales) };
    const service = new PlanNormCommonService(
        periods as never,
        repository as never,
        changes as never,
        roster as never,
        edits,
        queries as never,
    );
    return { service, stored, changes, cache, mirrors };
}

type Mocks = ReturnType<typeof makeService>;

/** Предпросмотр и запрос применения с тем, что он показал. */
async function applySeen(
    mocks: Mocks,
    patch: Partial<PlanCommonNormApplyInput> = {},
) {
    const preview = await mocks.service.preview(
        DOMAIN,
        PERIMETER,
        PRESENTATIONS,
        '2026-12-01',
    );
    const input: PlanCommonNormApplyInput = {
        code: PRESENTATIONS,
        unit: 'day',
        value: 2,
        validFrom: '2026-12-01',
        keepUserIds: [],
        expectedReplacedIds: preview.replaced.map(item => item.id),
        expectedStaysIds: preview.staysPersonal.map(item => item.id),
        deleteFutureIds: [],
        editorUserId: 447,
        ...patch,
    };
    return { preview, input };
}

describe('PlanNormCommonService — одна норма для всех', () => {
    it('предпросмотр: поимённо — продажи в периметре, уволенный — числом; остаются своими — будущая личная; получат план — у кого нормы нет', async () => {
        const mocks = makeService();

        const { preview } = await applySeen(mocks);

        expect(preview.validFrom).toBe('2026-12-01');
        expect(preview.replaced.map(item => item.id)).toEqual([
            'elena',
            'aida',
        ]);
        expect(preview.replaced[1]).toMatchObject({
            userId: 31,
            value: 20,
            periodUnit: 'month',
            status: 'active',
        });
        expect(preview.othersReplaced).toBe(1);
        expect(preview.staysPersonal).toEqual([
            expect.objectContaining({ id: 'aida-future', status: 'future' }),
        ]);
        expect(preview.newPlanUserIds).toEqual([40]);
        expect(mocks.changes.changeNorms).not.toHaveBeenCalled();
    });

    it('применение: общая, исключение (значение из предпросмотра) и удаление будущей — одной транзакцией; кэш и зеркало один раз', async () => {
        const mocks = makeService();
        const { input } = await applySeen(mocks, {
            keepUserIds: [31],
            deleteFutureIds: ['aida-future'],
        });

        const result = await mocks.service.apply(DOMAIN, PERIMETER, input);

        expect(mocks.changes.changeNorms).toHaveBeenCalledTimes(1);
        expect(mocks.changes.changeNorms.mock.calls[0][1]).toBe(PRESENTATIONS);
        expect(
            mocks.stored
                .filter(norm => norm.id.startsWith('new-'))
                .map(norm => [norm.userId, norm.unit, norm.value]),
        ).toEqual([
            [null, 'day', 2],
            [31, 'month', 20],
        ]);
        expect(mocks.stored.some(norm => norm.id === 'aida-future')).toBe(
            false,
        );
        expect(mocks.cache.invalidate).toHaveBeenCalledTimes(1);
        expect(mocks.mirrors.enqueue).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
            common: { id: 'new-0', userId: null },
            kept: [{ id: 'new-1', userId: 31 }],
            deleted: [
                expect.objectContaining({
                    id: 'aida-future',
                    status: 'future',
                }),
            ],
            mirrorQueued: true,
        });
    });

    it('«удалить» будущую — уходят и более старые версии с той же датой, все в deleted', async () => {
        const mocks = makeService();
        mocks.stored.push(
            record({
                id: 'v35',
                userId: 40,
                value: 35,
                validFrom: '2027-01-01',
                createdAt: 2,
            }),
            record({
                id: 'v40',
                userId: 40,
                value: 40,
                validFrom: '2027-01-01',
                createdAt: 3,
            }),
        );
        const { preview, input } = await applySeen(mocks, {
            deleteFutureIds: ['v40'],
        });
        expect(preview.staysPersonal.map(item => item.id)).toEqual([
            'aida-future',
            'v40',
        ]);

        const result = await mocks.service.apply(DOMAIN, PERIMETER, input);

        expect(result.deleted.map(item => item.id)).toEqual(['v35', 'v40']);
        expect(
            mocks.stored.filter(norm => norm.userId === 40).map(n => n.id),
        ).toEqual([]);
    });

    it('гонка: после предпросмотра появилась личная норма — 409, ничего не записано, кэш и зеркало не тронуты', async () => {
        const mocks = makeService();
        const { input } = await applySeen(mocks, { keepUserIds: [31] });
        mocks.stored.push(record({ id: 'newcomer', userId: 40, value: 15 }));

        const failure = mocks.service.apply(DOMAIN, PERIMETER, input);

        await expect(failure).rejects.toBeInstanceOf(ConflictException);
        await expect(failure).rejects.toThrow(PLAN_COMMON_NORM_STALE_MESSAGE);
        expect(mocks.stored.map(norm => norm.id)).toEqual([
            'elena',
            'aida',
            'aida-future',
            'fired',
            'newcomer',
        ]);
        expect(mocks.cache.invalidate).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('гонка: у исключения сменилось значение — 409, исключение со старым значением не записано', async () => {
        const mocks = makeService();
        const { input } = await applySeen(mocks, { keepUserIds: [31] });
        mocks.stored.push(
            record({
                id: 'aida-new',
                userId: 31,
                value: 50,
                validFrom: '2026-11-01',
                createdAt: 5,
            }),
        );

        await expect(
            mocks.service.apply(DOMAIN, PERIMETER, input),
        ).rejects.toThrow(PLAN_COMMON_NORM_STALE_MESSAGE);
        expect(mocks.stored.some(norm => norm.id.startsWith('new-'))).toBe(
            false,
        );
    });

    it('исключение, которому заменять нечего, — 409: ничего не записано', async () => {
        const mocks = makeService();
        const { input } = await applySeen(mocks, { keepUserIds: [31, 40] });

        await expect(
            mocks.service.apply(DOMAIN, PERIMETER, input),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(mocks.stored).toHaveLength(4);
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('запись упала (транзакция откатилась) — ошибка наружу, зеркало не ставится', async () => {
        const mocks = makeService();
        const { input } = await applySeen(mocks);
        mocks.changes.changeNorms.mockRejectedValueOnce(new Error('сбой базы'));

        await expect(
            mocks.service.apply(DOMAIN, PERIMETER, input),
        ).rejects.toThrow('сбой базы');
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });
});
