import { ConflictException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import {
    PLAN_PORTAL_PERIMETER,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import type { PlanNormDraft } from '../domain/plan-legacy.util';
import type { PlanNormRecord } from '../domain/plan-days.types';
import { PlanDaysEditService } from '../services/plan-days-edit.service';
import { PlanNormCommonService } from '../services/plan-norm-common.service';

/*
 * Одна норма для всех с исключениями: предпросмотр без записи и
 * применение одной транзакцией (общая + исключения — одним
 * createNormVersions), кэш и зеркало — один раз. Сервис правок — настоящий,
 * база, кэш и очередь — заглушки.
 */

const DOMAIN = 'alfacentr.bitrix24.ru';
const PRESENTATIONS = PLAN_INDICATOR_CODES.presentations_done;
const TODAY = '2026-12-17';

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

const NORMS = [
    record({ id: 'elena', userId: 25 }),
    record({ id: 'aida', userId: 31, value: 20 }),
    record({ id: 'fired', userId: 90 }),
];

function makeService(sales: number[] | null = [25, 31]) {
    const periods = {
        enabled: jest.fn().mockResolvedValue(true),
        portalReady: jest.fn().mockResolvedValue(7n),
        today: jest.fn().mockReturnValue(TODAY),
    };
    const repository = {
        listNorms: jest.fn().mockResolvedValue(NORMS),
        createNormVersions: jest.fn(
            (_portal: bigint, drafts: readonly PlanNormDraft[]) =>
                Promise.resolve(
                    drafts.map((draft, index) =>
                        record({ ...draft, id: `new-${index}`, createdAt: 9 }),
                    ),
                ),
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
        roster as never,
        edits,
        queries as never,
    );
    return { service, periods, repository, cache, mirrors, queries };
}

const INPUT = {
    code: PRESENTATIONS,
    unit: 'day' as const,
    value: 2,
    validFrom: '2026-12-01',
    keepUserIds: [31],
    editorUserId: 447,
};

describe('PlanNormCommonService — одна норма для всех', () => {
    it('применение: общая и исключение одной транзакцией; исключение — значение и срок действовавшей личной с той же датой; кэш и зеркало один раз', async () => {
        const mocks = makeService();

        const result = await mocks.service.apply(DOMAIN, INPUT);

        expect(mocks.periods.portalReady).toHaveBeenCalledTimes(1);
        expect(mocks.repository.createNormVersions).toHaveBeenCalledTimes(1);
        expect(mocks.repository.createNormVersions.mock.calls[0][1]).toEqual([
            expect.objectContaining({
                userId: null,
                unit: 'day',
                value: 2,
                validFrom: '2026-12-01',
                createdBy: 447,
            }),
            expect.objectContaining({
                userId: 31,
                unit: 'month',
                value: 20,
                validFrom: '2026-12-01',
                createdBy: 447,
            }),
        ]);
        expect(mocks.cache.invalidate).toHaveBeenCalledTimes(1);
        expect(mocks.mirrors.enqueue).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
            common: { id: 'new-0', userId: null },
            kept: [{ id: 'new-1', userId: 31 }],
            mirrorQueued: true,
        });
    });

    it('исключение, которому заменять нечего, — 409: ничего не записано, кэш и зеркало не тронуты', async () => {
        const mocks = makeService();

        await expect(
            mocks.service.apply(DOMAIN, { ...INPUT, keepUserIds: [31, 40] }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(mocks.repository.createNormVersions).not.toHaveBeenCalled();
        expect(mocks.cache.invalidate).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('запись упала (транзакция откатилась) — ошибка наружу, зеркало не ставится', async () => {
        const mocks = makeService();
        mocks.repository.createNormVersions.mockRejectedValueOnce(
            new Error('сбой базы'),
        );

        await expect(mocks.service.apply(DOMAIN, INPUT)).rejects.toThrow(
            'сбой базы',
        );
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('предпросмотр: поимённо — сотрудники продаж в периметре, уволенный — числом; без записи', async () => {
        const mocks = makeService();
        const perimeter: PlanPerimeter = PLAN_PORTAL_PERIMETER;

        const preview = await mocks.service.preview(
            DOMAIN,
            perimeter,
            PRESENTATIONS,
            '2026-12-01',
        );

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
        expect(mocks.repository.createNormVersions).not.toHaveBeenCalled();
    });
});
