import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PLAN_INDICATOR_CODES } from '../../constants/plan-indicators.const';
import {
    PLAN_PORTAL_PERIMETER,
    type PlanPerimeter,
} from '../../domain/plan-perimeter.util';
import { PlanDaysController } from '../controllers/plan-days.controller';
import { PlanMirrorController } from '../controllers/plan-mirror.controller';
import { PlanNormsController } from '../controllers/plan-norms.controller';

const DOMAIN = 'alfacentr.bitrix24.ru';
const EDITOR = { domain: DOMAIN, requesterUserId: '447' };
const CALLS = PLAN_INDICATOR_CODES.calls_done;

/** Руководитель одного из двух ОП: свои — 25 и 31. */
const OP_PERIMETER: PlanPerimeter = {
    userIds: new Set([25, 31, 447]),
    allSales: false,
};

function makeMocks(options: {
    enabled: boolean;
    canEdit: boolean;
    perimeter?: PlanPerimeter;
    /** Настройку включили сразу после первого чтения. */
    enabledAfterRead?: boolean;
}) {
    const order: string[] = [];
    const edits = {
        assertEnabled: jest.fn(() => {
            order.push('enabled');
            return options.enabled
                ? Promise.resolve()
                : Promise.reject(new ConflictException('выключено'));
        }),
        addNorms: jest.fn().mockResolvedValue({
            record: [{ id: 'n' }],
            mirrorQueued: true,
        }),
        deleteNorm: jest.fn().mockResolvedValue({
            record: { id: 'n' },
            mirrorQueued: false,
        }),
        saveDay: jest.fn().mockResolvedValue({
            record: {
                userId: 25,
                day: '2026-12-11',
                share: 0,
                reason: null,
                comment: null,
                updatedBy: 447,
                updatedAt: null,
            },
            mirrorQueued: false,
        }),
        saveOverride: jest.fn(),
        deleteOverride: jest.fn(),
    };
    const access = {
        assertCanEdit: jest.fn(() => {
            order.push('access');
            return options.canEdit
                ? Promise.resolve(options.perimeter ?? PLAN_PORTAL_PERIMETER)
                : Promise.reject(new ForbiddenException('нет права'));
        }),
        assertCanEditWithoutPerimeter: jest.fn(() => {
            order.push('access');
            return options.canEdit
                ? Promise.resolve()
                : Promise.reject(new ForbiddenException('нет права'));
        }),
    };
    const enabled = jest.fn().mockResolvedValue(options.enabled);
    if (options.enabledAfterRead) {
        enabled.mockResolvedValueOnce(false).mockResolvedValue(true);
    }
    const queries = {
        enabled,
        disabledNorms: jest.fn(() => ({ enabled: false, norms: [] })),
        disabledCalendar: jest.fn(() => ({ enabled: false, users: [] })),
        listNorms: jest.fn().mockResolvedValue({ enabled: true }),
        calendar: jest.fn().mockResolvedValue({ enabled: true }),
        normDtos: jest.fn().mockResolvedValue([{ id: 'n' }]),
        importLegacy: jest.fn().mockResolvedValue({
            alreadyImported: false,
            importedAt: null,
            norms: 0,
            users: 0,
        }),
    };
    const mirrors = { enqueue: jest.fn().mockResolvedValue(true) };
    return {
        order,
        edits,
        access,
        queries,
        mirrors,
        norms: new PlanNormsController(
            queries as never,
            edits as never,
            access as never,
        ),
        days: new PlanDaysController(
            queries as never,
            edits as never,
            access as never,
        ),
        mirror: new PlanMirrorController(
            edits as never,
            access as never,
            mirrors as never,
        ),
    };
}

describe('ручки правки планов — сначала «выключено» (409), потом право (403)', () => {
    it('выключено — 409 без проверки права и без записи', async () => {
        const mocks = makeMocks({ enabled: false, canEdit: false });

        await expect(
            mocks.norms.add({
                ...EDITOR,
                code: CALLS,
                periodUnit: 'month',
                value: 10,
                validFrom: '2026-12-01',
            }),
        ).rejects.toBeInstanceOf(ConflictException);
        await expect(
            mocks.days.saveDay({
                ...EDITOR,
                userId: 25,
                day: '2026-12-11',
                share: 0,
            }),
        ).rejects.toBeInstanceOf(ConflictException);
        await expect(mocks.mirror.run(EDITOR)).rejects.toBeInstanceOf(
            ConflictException,
        );
        await expect(mocks.norms.importLegacy(EDITOR)).rejects.toBeInstanceOf(
            ConflictException,
        );

        expect(mocks.access.assertCanEdit).not.toHaveBeenCalled();
        expect(
            mocks.access.assertCanEditWithoutPerimeter,
        ).not.toHaveBeenCalled();
        expect(mocks.edits.addNorms).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
        expect(mocks.queries.importLegacy).not.toHaveBeenCalled();
    });

    it('включено, права нет — 403 после проверки настройки', async () => {
        const mocks = makeMocks({ enabled: true, canEdit: false });

        await expect(mocks.mirror.run(EDITOR)).rejects.toBeInstanceOf(
            ForbiddenException,
        );
        expect(mocks.order).toEqual(['enabled', 'access']);
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('mirror/run с правом — зеркало портала в очередь', async () => {
        const mocks = makeMocks({ enabled: true, canEdit: true });

        await expect(mocks.mirror.run(EDITOR)).resolves.toEqual({
            queued: true,
        });
        expect(mocks.mirrors.enqueue).toHaveBeenCalledWith(DOMAIN, 'manual');
    });

    it('mirror/run и import-legacy — действия на весь портал: проверка права без периметра (сбой настроек видимости руководителю ОП не мешает)', async () => {
        const mocks = makeMocks({ enabled: true, canEdit: true });

        await mocks.mirror.run(EDITOR);
        await mocks.norms.importLegacy(EDITOR);

        expect(
            mocks.access.assertCanEditWithoutPerimeter,
        ).toHaveBeenCalledTimes(2);
        expect(mocks.access.assertCanEditWithoutPerimeter).toHaveBeenCalledWith(
            DOMAIN,
            '447',
        );
        expect(mocks.access.assertCanEdit).not.toHaveBeenCalled();
        expect(mocks.queries.importLegacy).toHaveBeenCalledWith(DOMAIN, 447);

        const denied = makeMocks({ enabled: true, canEdit: false });
        await expect(denied.norms.importLegacy(EDITOR)).rejects.toBeInstanceOf(
            ForbiddenException,
        );
        expect(denied.order).toEqual(['enabled', 'access']);
        expect(denied.queries.importLegacy).not.toHaveBeenCalled();
    });
});

describe('периметр правок: только свои сотрудники, «для всех» — при периметре на всех', () => {
    it('день и правки числа чужого сотрудника — 403 без записи; своего — запись', async () => {
        const mocks = makeMocks({
            enabled: true,
            canEdit: true,
            perimeter: OP_PERIMETER,
        });
        const day = { ...EDITOR, day: '2026-12-11', share: 0 as const };
        const override = {
            ...EDITOR,
            day: '2026-12-11',
            code: CALLS,
        };

        await expect(
            mocks.days.saveDay({ ...day, userId: 77 }),
        ).rejects.toThrow('Сотрудник не из ваших отделов продаж');
        await expect(
            mocks.days.saveOverride({ ...override, userId: 77, value: 1 }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
            mocks.days.deleteOverride({ ...override, userId: 77 }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(mocks.edits.saveDay).not.toHaveBeenCalled();
        expect(mocks.edits.saveOverride).not.toHaveBeenCalled();
        expect(mocks.edits.deleteOverride).not.toHaveBeenCalled();

        await mocks.days.saveDay({ ...day, userId: 25 });
        expect(mocks.edits.saveDay).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ userId: 25, editorUserId: 447 }),
        );
    });

    it('норма: чужому — 403; «для всех» при периметре не на всех — 403 с пояснением; своему — запись', async () => {
        const mocks = makeMocks({
            enabled: true,
            canEdit: true,
            perimeter: OP_PERIMETER,
        });
        const norm = {
            ...EDITOR,
            code: CALLS,
            periodUnit: 'month' as const,
            value: 10,
            validFrom: '2026-12-01',
        };

        await expect(
            mocks.norms.add({ ...norm, userId: 77 }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(mocks.norms.add(norm)).rejects.toThrow(
            'Норму «для всех» задаёт тот, кто видит всех сотрудников продаж',
        );
        await expect(
            mocks.norms.add({ ...norm, userId: null }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(mocks.edits.addNorms).not.toHaveBeenCalled();

        await mocks.norms.add({ ...norm, userId: 31 });
        expect(mocks.edits.addNorms).toHaveBeenCalledTimes(1);
    });

    it('удаление нормы — периметр проверяет сервис по самой норме', async () => {
        const mocks = makeMocks({
            enabled: true,
            canEdit: true,
            perimeter: OP_PERIMETER,
        });

        await mocks.norms.delete({
            ...EDITOR,
            id: '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f',
        });

        expect(mocks.edits.deleteNorm).toHaveBeenCalledWith(
            DOMAIN,
            '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f',
            OP_PERIMETER,
        );
    });
});

describe('чтения с причинами отсутствий — только с правом и в периметре', () => {
    it('нормы и календарь: включено и нет права — 403, данные не читаются', async () => {
        const mocks = makeMocks({ enabled: true, canEdit: false });

        await expect(mocks.norms.list(EDITOR)).rejects.toBeInstanceOf(
            ForbiddenException,
        );
        await expect(
            mocks.days.calendar({
                ...EDITOR,
                month: '2026-12',
                userIds: [25],
            }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(mocks.queries.listNorms).not.toHaveBeenCalled();
        expect(mocks.queries.calendar).not.toHaveBeenCalled();
    });

    it('календарь и нормы — с периметром спрашивающего (чужих отбрасывает сервис чтения)', async () => {
        const mocks = makeMocks({
            enabled: true,
            canEdit: true,
            perimeter: OP_PERIMETER,
        });
        const calendar = { ...EDITOR, month: '2026-12', userIds: [77, 25, 31] };

        await mocks.days.calendar(calendar);
        await mocks.norms.list(EDITOR);

        expect(mocks.queries.calendar).toHaveBeenCalledWith(
            calendar,
            OP_PERIMETER,
        );
        expect(mocks.queries.listNorms).toHaveBeenCalledWith(
            DOMAIN,
            OP_PERIMETER,
        );
    });

    it('выключено — ответ «выключено» без проверки права и без чтения данных', async () => {
        const mocks = makeMocks({ enabled: false, canEdit: false });

        await expect(mocks.norms.list(EDITOR)).resolves.toEqual({
            enabled: false,
            norms: [],
        });
        await expect(
            mocks.days.calendar({ ...EDITOR, month: '2026-12', userIds: [25] }),
        ).resolves.toEqual({ enabled: false, users: [] });

        expect(mocks.queries.disabledNorms).toHaveBeenCalledWith(DOMAIN);
        expect(mocks.queries.disabledCalendar).toHaveBeenCalledWith('2026-12');
        expect(mocks.queries.listNorms).not.toHaveBeenCalled();
        expect(mocks.queries.calendar).not.toHaveBeenCalled();
        expect(mocks.access.assertCanEdit).not.toHaveBeenCalled();
    });

    it('настройку включили сразу после чтения — настройка читается один раз, данных без права и периметра нет', async () => {
        const norms = makeMocks({
            enabled: false,
            canEdit: false,
            enabledAfterRead: true,
        });
        await expect(norms.norms.list(EDITOR)).resolves.toEqual({
            enabled: false,
            norms: [],
        });
        expect(norms.queries.enabled).toHaveBeenCalledTimes(1);
        expect(norms.queries.listNorms).not.toHaveBeenCalled();

        const days = makeMocks({
            enabled: false,
            canEdit: false,
            enabledAfterRead: true,
        });
        await expect(
            days.days.calendar({ ...EDITOR, month: '2026-12', userIds: [77] }),
        ).resolves.toEqual({ enabled: false, users: [] });
        expect(days.queries.enabled).toHaveBeenCalledTimes(1);
        expect(days.queries.calendar).not.toHaveBeenCalled();
    });
});
