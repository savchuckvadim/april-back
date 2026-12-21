import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import {
    PLAN_PORTAL_PERIMETER,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { PLAN_COMMON_NORM_FORBIDDEN_MESSAGE } from '../constants/plan-days.const';
import { PlanNormsCommonController } from '../controllers/plan-norms-common.controller';
import type { PlanNormApplyCommonRequestDto } from '../dto/plan-norm-common.dto';

/*
 * Ручки «одна норма для всех»: право — как у нормы «для всех» в norms/add
 * (периметр на всех сотрудников продаж), исключения — только в периметре;
 * выключено — 409 до проверки права.
 */

const DOMAIN = 'alfacentr.bitrix24.ru';
const BODY: PlanNormApplyCommonRequestDto = {
    domain: DOMAIN,
    requesterUserId: '447',
    code: PLAN_INDICATOR_CODES.presentations_done,
    periodUnit: 'day',
    value: 2,
    validFrom: '2026-12-01',
    expectedReplacedIds: ['elena-id', 'aida-id'],
    expectedStaysIds: ['aida-future-id'],
};

/** Руководитель одного из двух ОП: свои — 25, 31 и он сам. */
const OP_PERIMETER: PlanPerimeter = {
    userIds: new Set([25, 31, 447]),
    allSales: false,
};
/** Руководитель всех ОП: видит всех продаж, но не весь портал. */
const ALL_SALES: PlanPerimeter = {
    userIds: new Set([25, 31, 447]),
    allSales: true,
};

function makeController(
    perimeter: PlanPerimeter = PLAN_PORTAL_PERIMETER,
    enabled = true,
) {
    const common = {
        preview: jest.fn().mockResolvedValue({
            validFrom: '2026-12-01',
            replaced: [],
            othersReplaced: 0,
            staysPersonal: [],
            newPlanUserIds: [],
        }),
        apply: jest.fn().mockResolvedValue({
            common: { id: 'c' },
            kept: [],
            deleted: [],
            mirrorQueued: true,
        }),
    };
    const edits = {
        assertEnabled: jest.fn(() =>
            enabled
                ? Promise.resolve()
                : Promise.reject(new ConflictException('выключено')),
        ),
    };
    const access = { assertCanEdit: jest.fn().mockResolvedValue(perimeter) };
    const controller = new PlanNormsCommonController(
        common as never,
        edits as never,
        access as never,
    );
    return { controller, common, edits, access };
}

describe('norms/apply-common — одна норма для всех', () => {
    it('с правом на «для всех»: исключения и удаляемые без повторов, версии из предпросмотра — как есть, периметр и автор — из сессии', async () => {
        const mocks = makeController();

        await mocks.controller.apply({
            ...BODY,
            keepUserIds: [31, 25, 31],
            deleteFutureIds: ['aida-future-id', 'aida-future-id'],
        });

        expect(mocks.common.apply).toHaveBeenCalledWith(
            DOMAIN,
            PLAN_PORTAL_PERIMETER,
            {
                code: BODY.code,
                unit: 'day',
                value: 2,
                validFrom: '2026-12-01',
                keepUserIds: [31, 25],
                expectedReplacedIds: ['elena-id', 'aida-id'],
                expectedStaysIds: ['aida-future-id'],
                deleteFutureIds: ['aida-future-id'],
                editorUserId: 447,
            },
        );
    });

    it('без удаляемых — пустой список', async () => {
        const mocks = makeController();

        await mocks.controller.apply({ ...BODY, deleteFutureIds: null });

        expect(mocks.common.apply).toHaveBeenCalledWith(
            DOMAIN,
            PLAN_PORTAL_PERIMETER,
            expect.objectContaining({ deleteFutureIds: [], keepUserIds: [] }),
        );
    });

    it('периметр не на всех сотрудников продаж — 403 «для всех», ничего не создаётся', async () => {
        const mocks = makeController(OP_PERIMETER);

        const failure = mocks.controller.apply(BODY);

        await expect(failure).rejects.toBeInstanceOf(ForbiddenException);
        await expect(failure).rejects.toThrow(
            PLAN_COMMON_NORM_FORBIDDEN_MESSAGE,
        );
        expect(mocks.common.apply).not.toHaveBeenCalled();
    });

    it('исключение вне периметра — 403 с номерами, ничего не создаётся', async () => {
        const mocks = makeController(ALL_SALES);

        const failure = mocks.controller.apply({
            ...BODY,
            keepUserIds: [25, 77, 78],
        });

        await expect(failure).rejects.toBeInstanceOf(ForbiddenException);
        await expect(failure).rejects.toThrow('77, 78');
        expect(mocks.common.apply).not.toHaveBeenCalled();
    });

    it('выключено — 409 до проверки права', async () => {
        const mocks = makeController(PLAN_PORTAL_PERIMETER, false);

        await expect(mocks.controller.apply(BODY)).rejects.toBeInstanceOf(
            ConflictException,
        );
        expect(mocks.access.assertCanEdit).not.toHaveBeenCalled();
        expect(mocks.common.apply).not.toHaveBeenCalled();
    });
});

describe('norms/apply-common/preview — кого заменит', () => {
    const PREVIEW = {
        domain: DOMAIN,
        requesterUserId: '447',
        code: BODY.code,
        validFrom: '2026-12-01',
    };

    it('с правом — предпросмотр в периметре того, кто спрашивает', async () => {
        const mocks = makeController(ALL_SALES);

        await mocks.controller.preview(PREVIEW);

        expect(mocks.common.preview).toHaveBeenCalledWith(
            DOMAIN,
            ALL_SALES,
            BODY.code,
            '2026-12-01',
        );
    });

    it('без права на «для всех» — 403; выключено — 409 до права', async () => {
        const forbidden = makeController(OP_PERIMETER);
        await expect(
            forbidden.controller.preview(PREVIEW),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(forbidden.common.preview).not.toHaveBeenCalled();

        const disabled = makeController(PLAN_PORTAL_PERIMETER, false);
        await expect(
            disabled.controller.preview(PREVIEW),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(disabled.access.assertCanEdit).not.toHaveBeenCalled();
    });
});
