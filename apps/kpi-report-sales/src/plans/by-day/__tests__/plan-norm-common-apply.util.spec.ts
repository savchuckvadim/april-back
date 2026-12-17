import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import { PLAN_NORMS_BEGINNING } from '../constants/plan-days.const';
import {
    PLAN_COMMON_NORM_DELETE_NOT_FUTURE_MESSAGE,
    PLAN_COMMON_NORM_STALE_MESSAGE,
} from '../constants/plan-norm-common.const';
import type { PlanNormRecord } from '../domain/plan-days.types';
import {
    commonNormChange,
    type PlanCommonNormApplyInput,
} from '../domain/plan-norm-common-apply.util';
import {
    commonNormPreview,
    type PlanCommonNormScope,
} from '../domain/plan-norm-common.util';
import { normTimeline, pickNorm } from '../domain/plan-norm-select.util';

/*
 * Применение общей нормы по нормам из транзакции записи: что видел
 * человек в предпросмотре (кого заменит, у кого останется своя), должно
 * совпасть с пересчётом — иначе 409 без записи; будущие личные из
 * «останутся» удаляются, прочее — 409/403.
 */

const PRESENTATIONS = PLAN_INDICATOR_CODES.presentations_done;
const TODAY = '2026-12-17';
const SCOPE: PlanCommonNormScope = {
    sales: [25, 31, 40],
    inPerimeter: userId => userId !== 77,
};

let seq = 0;
const norm = (overrides: Partial<PlanNormRecord>): PlanNormRecord => {
    seq += 1;
    return {
        id: `n${seq}`,
        userId: null,
        code: PRESENTATIONS,
        unit: 'month',
        value: 30,
        validFrom: PLAN_NORMS_BEGINNING,
        createdAt: seq,
        createdBy: null,
        ...overrides,
    };
};

const ELENA = norm({ id: 'elena', userId: 25 });
const AIDA = norm({ id: 'aida', userId: 31, value: 20 });
const AIDA_FUTURE = norm({
    id: 'aida-future',
    userId: 31,
    value: 25,
    validFrom: '2027-02-01',
});
const NORMS = [ELENA, AIDA, AIDA_FUTURE];

/** Запрос с тем, что показал предпросмотр на этих нормах. */
const inputSeen = (
    seen: readonly PlanNormRecord[],
    patch: Partial<PlanCommonNormApplyInput> = {},
): PlanCommonNormApplyInput => {
    const preview = commonNormPreview(seen, PRESENTATIONS, '2026-12-01', SCOPE);
    return {
        code: PRESENTATIONS,
        unit: 'day',
        value: 2,
        validFrom: '2026-12-01',
        keepUserIds: [],
        expectedReplacedIds: preview.listed.map(item => item.id),
        expectedStaysIds: preview.stays.map(item => item.id),
        deleteFutureIds: [],
        editorUserId: 447,
        ...patch,
    };
};

describe('применение общей нормы (commonNormChange)', () => {
    it('нормы не менялись — общая, исключение со значением из предпросмотра; ничего не удаляется', () => {
        const change = commonNormChange(
            NORMS,
            inputSeen(NORMS, { keepUserIds: [31] }),
            SCOPE,
            TODAY,
        );

        expect(change.deleteIds).toEqual([]);
        expect(change.drafts.map(draft => [draft.userId, draft.value])).toEqual(
            [
                [null, 2],
                [31, 20],
            ],
        );
    });

    it('гонка: между предпросмотром и применением появилась личная норма — 409 «нормы изменились»', () => {
        const seen = inputSeen(NORMS);
        const newcomer = norm({ id: 'newcomer', userId: 40, value: 15 });

        const run = (): unknown =>
            commonNormChange([...NORMS, newcomer], seen, SCOPE, TODAY);

        expect(run).toThrow(ConflictException);
        expect(run).toThrow(PLAN_COMMON_NORM_STALE_MESSAGE);
    });

    it('гонка: у исключения сменилось значение (новая версия) — 409, а не исключение с новым значением', () => {
        const seen = inputSeen(NORMS, { keepUserIds: [31] });
        const changed = norm({
            id: 'aida-new',
            userId: 31,
            value: 50,
            validFrom: '2026-11-01',
        });

        expect(() =>
            commonNormChange([...NORMS, changed], seen, SCOPE, TODAY),
        ).toThrow(PLAN_COMMON_NORM_STALE_MESSAGE);
    });

    it('гонка: появилась личная норма позже даты общей (останется своей) — 409', () => {
        const seen = inputSeen(NORMS);
        const later = norm({
            id: 'later',
            userId: 25,
            validFrom: '2027-01-10',
        });

        expect(() =>
            commonNormChange([...NORMS, later], seen, SCOPE, TODAY),
        ).toThrow(PLAN_COMMON_NORM_STALE_MESSAGE);
    });

    it('будущая личная из «останутся» — удаляется в том же изменении', () => {
        const change = commonNormChange(
            NORMS,
            inputSeen(NORMS, { deleteFutureIds: ['aida-future'] }),
            SCOPE,
            TODAY,
        );

        expect(change.deleteIds).toEqual(['aida-future']);
        expect(change.drafts).toHaveLength(1);
    });

    it('«удалить» будущую — удаляются все версии сотрудника с той же датой: 35 (раньше) и 40 (позже) с 01.01.2027 → с 01.01.2027 действует общая', () => {
        const earlier = norm({
            id: 'v35',
            userId: 40,
            value: 35,
            validFrom: '2027-01-01',
        });
        const later = norm({
            id: 'v40',
            userId: 40,
            value: 40,
            validFrom: '2027-01-01',
        });
        const norms = [...NORMS, earlier, later];
        const seen = inputSeen(norms, { deleteFutureIds: ['v40'] });
        expect(seen.expectedStaysIds).toEqual(['aida-future', 'v40']);

        const change = commonNormChange(norms, seen, SCOPE, TODAY);

        expect(change.deleteIds).toEqual(['v35', 'v40']);
        const written = [
            ...norms.filter(item => !change.deleteIds.includes(item.id)),
            ...change.drafts.map((draft, index) =>
                norm({ ...draft, id: `new-${index}` }),
            ),
        ];
        const acting = pickNorm(
            normTimeline(written, 40, PRESENTATIONS),
            '2027-01-01',
        );
        expect(acting).toMatchObject({ userId: null, value: 2 });
    });

    it('удалить уже начавшуюся, заменяемую, общую или чужого показателя — 409', () => {
        const started = norm({
            id: 'started',
            userId: 25,
            validFrom: '2026-12-10',
        });
        const norms = [...NORMS, started];
        for (const id of ['started', 'aida', 'missing']) {
            const run = (): unknown =>
                commonNormChange(
                    norms,
                    inputSeen(norms, { deleteFutureIds: [id] }),
                    SCOPE,
                    TODAY,
                );
            expect(run).toThrow(ConflictException);
            expect(run).toThrow(PLAN_COMMON_NORM_DELETE_NOT_FUTURE_MESSAGE);
        }
    });

    it('удалить будущую личную сотрудника вне периметра — 403', () => {
        const foreign = norm({
            id: 'foreign-future',
            userId: 77,
            validFrom: '2027-02-01',
        });
        const norms = [...NORMS, foreign];

        expect(() =>
            commonNormChange(
                norms,
                inputSeen(norms, { deleteFutureIds: ['foreign-future'] }),
                SCOPE,
                TODAY,
            ),
        ).toThrow(ForbiddenException);
    });
});
