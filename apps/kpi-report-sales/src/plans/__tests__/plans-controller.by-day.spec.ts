import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PlansController } from '../plans.controller';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    type PlanPeriodType,
} from '../constants/plan-indicators.const';
import type { PlansConfigDto } from '../dto/plans-config.dto';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;

const configOf = (periodType: PlanPeriodType): PlansConfigDto => ({
    version: 1,
    indicators: [{ code: CALLS, enabled: true, customName: null, periodType }],
});

function makeController(
    options: { plansByDay?: boolean; canEdit?: boolean } = {},
) {
    const userGet = jest.fn().mockResolvedValue({ result: [] });
    const bitrix = {
        user: {
            get: userGet,
            listFields: jest.fn().mockResolvedValue({ result: [] }),
        },
    };
    const pbx = { init: jest.fn().mockResolvedValue({ bitrix }) };
    const config = {
        getConfig: jest
            .fn()
            .mockResolvedValue(configOf(PLAN_PERIOD_TYPE.month)),
        saveConfig: jest.fn((_domain: string, saved: PlansConfigDto) =>
            Promise.resolve(saved),
        ),
    };
    const viewSettings = {
        read: jest.fn().mockResolvedValue({
            dueEnabled: false,
            decisionCallsEnabled: false,
        }),
    };
    const reader = {
        enabled: jest.fn().mockResolvedValue(options.plansByDay ?? false),
    };
    const access = {
        assertCanEdit: jest.fn(() =>
            options.canEdit === false
                ? Promise.reject(new ForbiddenException('нет права'))
                : Promise.resolve(),
        ),
    };
    const mirrors = { enqueue: jest.fn().mockResolvedValue(true) };
    const controller = new PlansController(
        pbx as never,
        config as never,
        viewSettings as never,
        reader as never,
        access as never,
        mirrors as never,
    );
    return { controller, pbx, access, mirrors };
}

const saveTargets = {
    domain: DOMAIN,
    requesterUserId: '447',
    targets: [{ userId: 25, code: CALLS, value: 10 }],
};

describe('PlansController и планы по дням', () => {
    it('config/get отдаёт признак планов по дням', async () => {
        const off = makeController();
        const on = makeController({ plansByDay: true });

        expect(
            (await off.controller.getConfig({ domain: DOMAIN })).plansByDay,
        ).toBe(false);
        expect(
            (await on.controller.getConfig({ domain: DOMAIN })).plansByDay,
        ).toBe(true);
    });

    it('сохранение полей: нет права (не ОП/ЦУП) — 403, Битрикс не трогается', async () => {
        const { controller, pbx, access } = makeController({ canEdit: false });

        await expect(
            controller.saveTargets(saveTargets),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(access.assertCanEdit).toHaveBeenCalledWith(DOMAIN, '447');
        expect(pbx.init).not.toHaveBeenCalled();
    });

    it('включены планы по дням — сохранение полей 409', async () => {
        const { controller, pbx } = makeController({ plansByDay: true });

        await expect(
            controller.saveTargets(saveTargets),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(pbx.init).not.toHaveBeenCalled();
    });

    it('выключены и право есть — сохранение полей как раньше (идёт в Битрикс)', async () => {
        const { controller, pbx } = makeController();

        await controller
            .saveTargets({ ...saveTargets, targets: [] })
            .catch(() => undefined);

        expect(pbx.init).toHaveBeenCalledWith(DOMAIN);
    });

    it('смена периода в конфиге при планах по дням — зеркало ростера по показателю; при выключенных — нет', async () => {
        const on = makeController({ plansByDay: true });
        await on.controller.saveConfig({
            domain: DOMAIN,
            config: configOf(PLAN_PERIOD_TYPE.quarter),
        });
        expect(on.mirrors.enqueue).toHaveBeenCalledWith(
            DOMAIN,
            'config',
            null,
            [CALLS],
        );

        const off = makeController();
        await off.controller.saveConfig({
            domain: DOMAIN,
            config: configOf(PLAN_PERIOD_TYPE.quarter),
        });
        expect(off.mirrors.enqueue).not.toHaveBeenCalled();

        const same = makeController({ plansByDay: true });
        await same.controller.saveConfig({
            domain: DOMAIN,
            config: configOf(PLAN_PERIOD_TYPE.month),
        });
        expect(same.mirrors.enqueue).not.toHaveBeenCalled();
    });
});
