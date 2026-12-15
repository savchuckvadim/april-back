import { ConflictException } from '@nestjs/common';
import { PlansController } from '../plans.controller';
import { PLAN_INDICATOR_CODES } from '../constants/plan-indicators.const';

const DOMAIN = 'alfacentr.bitrix24.ru';

function makeController(plansByDay: boolean) {
    const userGet = jest.fn().mockResolvedValue({ result: [] });
    const bitrix = {
        user: {
            get: userGet,
            listFields: jest.fn().mockResolvedValue({ result: [] }),
        },
    };
    const pbx = { init: jest.fn().mockResolvedValue({ bitrix }) };
    const config = {
        getConfig: jest.fn().mockResolvedValue({ version: 1, indicators: [] }),
    };
    const viewSettings = {
        read: jest.fn().mockResolvedValue({
            dueEnabled: false,
            decisionCallsEnabled: false,
        }),
    };
    const reader = { enabled: jest.fn().mockResolvedValue(plansByDay) };
    const controller = new PlansController(
        pbx as never,
        config as never,
        viewSettings as never,
        reader as never,
    );
    return { controller, pbx };
}

describe('PlansController и планы по дням', () => {
    it('config/get отдаёт признак планов по дням', async () => {
        const off = makeController(false);
        const on = makeController(true);

        expect(
            (await off.controller.getConfig({ domain: DOMAIN })).plansByDay,
        ).toBe(false);
        expect(
            (await on.controller.getConfig({ domain: DOMAIN })).plansByDay,
        ).toBe(true);
    });

    it('включены планы по дням — сохранение полей 409, Битрикс не трогается', async () => {
        const { controller, pbx } = makeController(true);

        await expect(
            controller.saveTargets({
                domain: DOMAIN,
                targets: [
                    {
                        userId: 25,
                        code: PLAN_INDICATOR_CODES.calls_done,
                        value: 10,
                    },
                ],
            }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(pbx.init).not.toHaveBeenCalled();
    });

    it('выключены — сохранение полей как раньше (идёт в Битрикс)', async () => {
        const { controller, pbx } = makeController(false);

        await controller
            .saveTargets({ domain: DOMAIN, targets: [] })
            .catch(() => undefined);

        expect(pbx.init).toHaveBeenCalledWith(DOMAIN);
    });
});
