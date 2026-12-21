import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import {
    PLAN_PORTAL_PERIMETER,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { PlanNormsController } from '../controllers/plan-norms.controller';
import type { PlanNormAddRequestDto } from '../dto/plan-norm-add.dto';
import type { PlanNormAddInput } from '../services/plan-days-edit.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const NORM: PlanNormAddRequestDto = {
    domain: DOMAIN,
    requesterUserId: '447',
    code: PLAN_INDICATOR_CODES.calls_done,
    periodUnit: 'month',
    value: 40,
    validFrom: '2026-12-01',
};

/** Руководитель одного из двух ОП: свои — 25, 31 и он сам. */
const OP_PERIMETER: PlanPerimeter = {
    userIds: new Set([25, 31, 447]),
    allSales: false,
};

interface NormStub {
    id: string;
    userId: number | null;
}

function makeController(perimeter: PlanPerimeter = OP_PERIMETER) {
    const edits = {
        assertEnabled: jest.fn().mockResolvedValue(undefined),
        addNorms: jest.fn((_domain: string, input: PlanNormAddInput) =>
            Promise.resolve({
                record: input.targets.map(
                    (userId, index): NormStub => ({ id: `n${index}`, userId }),
                ),
                mirrorQueued: true,
            }),
        ),
    };
    const access = {
        assertCanEdit: jest.fn().mockResolvedValue(perimeter),
    };
    const queries = {
        normDtos: jest.fn((_domain: string, records: NormStub[]) =>
            Promise.resolve(
                records.map(record => ({ ...record, status: 'active' })),
            ),
        ),
    };
    const controller = new PlanNormsController(
        queries as never,
        edits as never,
        access as never,
    );
    return { controller, edits, access, queries };
}

describe('norms/add — норма сразу нескольким сотрудникам (userIds)', () => {
    it('свои сотрудники: одно добавление на всех (без повторов), norms — все версии по порядку, norm — первая, зеркало один раз', async () => {
        const mocks = makeController();

        const response = await mocks.controller.add({
            ...NORM,
            userIds: [31, 25, 31],
        });

        expect(mocks.edits.addNorms).toHaveBeenCalledTimes(1);
        expect(mocks.edits.addNorms).toHaveBeenCalledWith(DOMAIN, {
            targets: [31, 25],
            code: NORM.code,
            unit: 'month',
            value: 40,
            validFrom: '2026-12-01',
            editorUserId: 447,
        });
        expect(response.norms.map(norm => norm.userId)).toEqual([31, 25]);
        expect(response.norm).toBe(response.norms[0]);
        expect(response.mirrorQueued).toBe(true);
        expect(mocks.queries.normDtos).toHaveBeenCalledTimes(1);
    });

    it('хоть один вне периметра — 403 на всё добавление, ничего не создано, в тексте — кто вне периметра', async () => {
        const mocks = makeController();

        const failure = mocks.controller.add({
            ...NORM,
            userIds: [25, 77, 31, 78],
        });

        await expect(failure).rejects.toBeInstanceOf(ForbiddenException);
        await expect(failure).rejects.toThrow('77, 78');
        expect(mocks.edits.addNorms).not.toHaveBeenCalled();
        expect(mocks.queries.normDtos).not.toHaveBeenCalled();
    });

    it('одиночный userId и норма «для всех» — как раньше; norms — массив из одной, norm — она же', async () => {
        const single = makeController();
        const personal = await single.controller.add({ ...NORM, userId: 25 });

        expect(single.edits.addNorms).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ targets: [25] }),
        );
        expect(personal.norms).toHaveLength(1);
        expect(personal.norm).toEqual({
            id: 'n0',
            userId: 25,
            status: 'active',
        });
        expect(personal.norm).toBe(personal.norms[0]);

        const all = makeController(PLAN_PORTAL_PERIMETER);
        const common = await all.controller.add(NORM);

        expect(all.edits.addNorms).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ targets: [null] }),
        );
        expect(common.norms).toEqual([common.norm]);
        expect(common.norm.userId).toBeNull();
    });

    it('userId и userIds вместе (в обход DTO) — 400 до проверки права и записи', async () => {
        const mocks = makeController();

        await expect(
            mocks.controller.add({ ...NORM, userId: 25, userIds: [31] }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(mocks.edits.assertEnabled).not.toHaveBeenCalled();
        expect(mocks.access.assertCanEdit).not.toHaveBeenCalled();
        expect(mocks.edits.addNorms).not.toHaveBeenCalled();
    });
});
