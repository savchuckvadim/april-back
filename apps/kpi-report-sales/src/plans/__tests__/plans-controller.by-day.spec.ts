import {
    BadRequestException,
    ForbiddenException,
    Logger,
} from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import type { PortalSessionRequest } from '@lib/auth';
import { PlansController } from '../plans.controller';
import {
    PLAN_INDICATOR_CODES,
    PLAN_PERIOD_TYPE,
    planIndicatorUfName,
    type PlanPeriodType,
} from '../constants/plan-indicators.const';
import { PlanTargetsSaveRequestDto } from '../dto/plan-targets.dto';
import {
    PlansConfigSaveRequestDto,
    type PlansConfigDto,
} from '../dto/plans-config.dto';
import { PlanConfigSaveService } from '../services/plan-config-save.service';
import { PlanEditAccessService } from '../services/plan-edit-access.service';
import { PlanTargetsReadService } from '../services/plan-targets-read.service';
import { PlanTargetsSaveService } from '../services/plan-targets-save.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const CALLS = PLAN_INDICATOR_CODES.calls_done;
const INT_MAX = 2_147_483_647;

/** Тела — через тот же глобальный ValidationPipe, что в bootstrap. */
const pipe = createGlobalValidationPipe();
const parse = <T>(metatype: new () => T, value: object): Promise<T> =>
    pipe.transform(value, { type: 'body', metatype }) as Promise<T>;

const configOf = (periodType: PlanPeriodType): PlansConfigDto => ({
    version: 1,
    indicators: [{ code: CALLS, enabled: true, customName: null, periodType }],
});

/** Запрос, прошедший guard: владелец ключа — в request.user. */
const requestOf = (bitrixUserId?: string): PortalSessionRequest =>
    ({
        user: bitrixUserId
            ? { sub: 's', login: 'l', role: 'client', bitrixUserId }
            : undefined,
    }) as unknown as PortalSessionRequest;

function makeController(
    options: {
        plansByDay?: boolean;
        headOf?: string | null;
        norms?: number | Error;
        fieldsError?: Error;
        /** Настройки видимости («Отдел продаж», уровень рядовых) не прочитались. */
        visibilityDown?: boolean;
    } = {},
) {
    const order: string[] = [];
    const batchUpdate = jest.fn(() => order.push('fields'));
    const bitrix = {
        user: {
            get: jest.fn().mockResolvedValue({ result: [] }),
            listFields: jest.fn().mockResolvedValue({
                result: Object.values(PLAN_INDICATOR_CODES).map(code => ({
                    FIELD_NAME: planIndicatorUfName(code),
                })),
            }),
        },
        batch: { user: { update: batchUpdate } },
        api: {
            callBatchWithConcurrency: options.fieldsError
                ? jest.fn().mockRejectedValue(options.fieldsError)
                : jest.fn().mockResolvedValue([]),
            call: jest.fn().mockResolvedValue({
                result: [
                    {
                        ID: '25',
                        ACTIVE: true,
                        [planIndicatorUfName(CALLS)]: '30',
                    },
                    { ID: '31', ACTIVE: true },
                ],
            }),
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
    const structure = {
        getStructure: jest.fn(
            (
                _domain: string,
                _group: string,
                _userId: number,
                _reset: boolean,
                opts: {
                    onForcedVisibilityUnavailable?: (error: unknown) => void;
                    onEmployeeDefaultUnavailable?: (error: unknown) => void;
                },
            ) => {
                if (options.visibilityDown) {
                    opts.onForcedVisibilityUnavailable?.(new Error('db down'));
                    opts.onEmployeeDefaultUnavailable?.(new Error('db down'));
                }
                return Promise.resolve({
                    salesDepartments: [],
                    currentUser: {
                        headOf: options.headOf ?? 'op',
                        userId: 447,
                    },
                });
            },
        ),
    };
    const superUsers = { isSuperUser: jest.fn().mockResolvedValue(false) };
    const access = new PlanEditAccessService(
        structure as never,
        superUsers as never,
    );
    const mirrors = { enqueue: jest.fn().mockResolvedValue(true) };
    const periods = {
        enabled: jest.fn().mockResolvedValue(options.plansByDay ?? false),
        portalReady: jest.fn(() => {
            order.push('portalReady');
            return Promise.resolve(7n);
        }),
    };
    const repository = {
        requirePortalId: jest.fn().mockResolvedValue(7n),
        countNorms:
            options.norms instanceof Error
                ? jest.fn().mockRejectedValue(options.norms)
                : jest.fn().mockResolvedValue(options.norms ?? 0),
    };
    const sync = { resetImportMark: jest.fn().mockResolvedValue(undefined) };
    const journal = {
        record: jest.fn(() => {
            order.push('journal');
            return Promise.resolve();
        }),
    };
    const roster = { rosterOf: jest.fn().mockResolvedValue([25, 31]) };
    const targetsSave = new PlanTargetsSaveService(
        pbx as never,
        periods as never,
        repository as never,
        sync as never,
        journal as never,
        mirrors as never,
    );
    const configSave = new PlanConfigSaveService(
        pbx as never,
        config as never,
        viewSettings as never,
        reader as never,
        repository as never,
        roster as never,
        journal as never,
        mirrors as never,
    );
    const targetsRead = new PlanTargetsReadService(
        pbx as never,
        periods as never,
        config as never,
    );
    const controller = new PlansController(
        config as never,
        viewSettings as never,
        reader as never,
        access,
        configSave,
        targetsRead,
        targetsSave,
    );
    const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    return {
        controller,
        pbx,
        bitrix,
        structure,
        mirrors,
        batchUpdate,
        journal,
        sync,
        periods,
        config,
        roster,
        warn,
        order,
    };
}

const PROD_BODY = {
    domain: DOMAIN,
    targets: [{ userId: 25, code: CALLS, value: 10 }],
};

describe('PlansController — старые ручки как на проде, планы по дням', () => {
    afterEach(() => jest.restoreAllMocks());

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

    it('targets/save телом прода { domain, targets } (без requesterUserId): проходит глобальный ValidationPipe, поля пишутся, право не проверяется, одна строка warn', async () => {
        const mocks = makeController({ headOf: 'group' });
        const dto = await parse(PlanTargetsSaveRequestDto, PROD_BODY);

        expect(dto.requesterUserId).toBeUndefined();
        await expect(
            mocks.controller.saveTargets(dto, requestOf()),
        ).resolves.toEqual({ updatedUsers: 1 });
        expect(mocks.batchUpdate).toHaveBeenCalledWith('plan_targets_25', 25, {
            [planIndicatorUfName(CALLS)]: 10,
        });
        expect(mocks.structure.getStructure).not.toHaveBeenCalled();
        expect(mocks.warn).toHaveBeenCalledTimes(1);
        expect(String(mocks.warn.mock.calls[0][0])).toContain(
            'targets/save без requesterUserId',
        );
        // Норм у портала нет — журнал не пишется (как прод).
        expect(mocks.journal.record).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('requesterUserId: null — то же, что поля нет (как на проде): без проверки права', async () => {
        const mocks = makeController({ headOf: null });
        const dto = await parse(PlanTargetsSaveRequestDto, {
            ...PROD_BODY,
            requesterUserId: null,
        });

        expect(dto.requesterUserId).toBeUndefined();
        await expect(
            mocks.controller.saveTargets(dto, requestOf()),
        ).resolves.toEqual({ updatedUsers: 1 });
        expect(mocks.structure.getStructure).not.toHaveBeenCalled();

        const config = await parse(PlansConfigSaveRequestDto, {
            domain: DOMAIN,
            requesterUserId: null,
            config: configOf(PLAN_PERIOD_TYPE.month),
        });
        expect(config.requesterUserId).toBeUndefined();
    });

    it('домен в targets/save и config/save — без пробелов и в нижнем регистре', async () => {
        const targets = await parse(PlanTargetsSaveRequestDto, {
            ...PROD_BODY,
            domain: '  AlfaCentr.Bitrix24.RU ',
        });
        const config = await parse(PlansConfigSaveRequestDto, {
            domain: 'AlfaCentr.Bitrix24.ru',
            config: configOf(PLAN_PERIOD_TYPE.month),
        });

        expect(targets.domain).toBe(DOMAIN);
        expect(config.domain).toBe(DOMAIN);
    });

    it('targets/save: сотрудник и значение — до 2 147 483 647 (integer-поле), значение ≥ 0; больше — 400', async () => {
        await expect(
            parse(PlanTargetsSaveRequestDto, {
                domain: DOMAIN,
                targets: [{ userId: INT_MAX, code: CALLS, value: INT_MAX }],
            }),
        ).resolves.toBeDefined();
        for (const item of [
            { userId: INT_MAX + 1, code: CALLS, value: 1 },
            { userId: 25, code: CALLS, value: INT_MAX + 1 },
            { userId: 25, code: CALLS, value: -1 },
        ]) {
            await expect(
                parse(PlanTargetsSaveRequestDto, {
                    domain: DOMAIN,
                    targets: [item],
                }),
            ).rejects.toBeInstanceOf(BadRequestException);
        }
    });

    it('targets/save: значение вне пределов — 400 с русским текстом (предел — из константы), а не английским class-validator', async () => {
        const cases: [number, string][] = [
            [INT_MAX + 1, 'План не больше 2 147 483 647'],
            [-1, 'План не может быть отрицательным'],
        ];

        for (const [value, text] of cases) {
            const error = await parse(PlanTargetsSaveRequestDto, {
                domain: DOMAIN,
                targets: [{ userId: 25, code: CALLS, value }],
            }).then(
                () => null,
                (rejected: unknown) => rejected,
            );

            expect(error).toBeInstanceOf(BadRequestException);
            expect((error as BadRequestException).getResponse()).toEqual(
                expect.objectContaining({
                    message: [expect.stringContaining(text) as unknown],
                }),
            );
        }
    });

    it('config/save телом прода (без requesterUserId) — как раньше', async () => {
        const mocks = makeController({ headOf: null });
        const dto = await parse(PlansConfigSaveRequestDto, {
            domain: DOMAIN,
            config: configOf(PLAN_PERIOD_TYPE.month),
        });

        const saved = await mocks.controller.saveConfig(dto, requestOf());
        expect(saved.config.indicators).toEqual([
            expect.objectContaining({ code: CALLS, enabled: true }),
        ]);
        expect(mocks.config.saveConfig).toHaveBeenCalled();
        expect(mocks.structure.getStructure).not.toHaveBeenCalled();
    });

    it('requesterUserId прислан (даже числом) — проверка права: не ОП/ЦУП — 403, ни Битрикса, ни конфига', async () => {
        const mocks = makeController({ headOf: 'group' });
        const targets = await parse(PlanTargetsSaveRequestDto, {
            ...PROD_BODY,
            requesterUserId: 447,
        });
        const config = await parse(PlansConfigSaveRequestDto, {
            domain: DOMAIN,
            requesterUserId: '447',
            config: configOf(PLAN_PERIOD_TYPE.month),
        });

        expect(targets.requesterUserId).toBe('447');
        await expect(
            mocks.controller.saveTargets(targets, requestOf('447')),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
            mocks.controller.saveConfig(config, requestOf('447')),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.config.saveConfig).not.toHaveBeenCalled();
    });

    it('requesterUserId прислан, у руководителя ОП не прочитались настройки видимости — targets/save и config/save проходят (периметр не применяется, право от настроек не зависит)', async () => {
        const mocks = makeController({ headOf: 'op', visibilityDown: true });
        const targets = await parse(PlanTargetsSaveRequestDto, {
            ...PROD_BODY,
            requesterUserId: '447',
        });
        const config = await parse(PlansConfigSaveRequestDto, {
            domain: DOMAIN,
            requesterUserId: '447',
            config: configOf(PLAN_PERIOD_TYPE.month),
        });

        await expect(
            mocks.controller.saveTargets(targets, requestOf('447')),
        ).resolves.toEqual({ updatedUsers: 1 });
        const saved = await mocks.controller.saveConfig(
            config,
            requestOf('447'),
        );
        expect(saved.config.indicators).toEqual([
            expect.objectContaining({ code: CALLS }),
        ]);
        expect(mocks.structure.getStructure).toHaveBeenCalledTimes(2);
        expect(mocks.batchUpdate).toHaveBeenCalled();
        expect(mocks.config.saveConfig).toHaveBeenCalled();
    });

    it('выключено, нормы уже есть — сначала поля как на проде, ПОСЛЕ удачной записи — журнал', async () => {
        const mocks = makeController({ norms: 4 });

        await mocks.controller.saveTargets(
            await parse(PlanTargetsSaveRequestDto, {
                ...PROD_BODY,
                requesterUserId: '447',
            }),
            requestOf('447'),
        );

        expect(mocks.journal.record).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            [expect.objectContaining({ userId: 25, code: CALLS, value: 10 })],
            447,
        );
        expect(mocks.order).toEqual(['fields', 'journal']);
        expect(mocks.sync.resetImportMark).not.toHaveBeenCalled();
    });

    it('выключено: запись полей упала — журнала нет (исключение — как на проде)', async () => {
        const mocks = makeController({
            norms: 4,
            fieldsError: new Error('Битрикс недоступен'),
        });

        await expect(
            mocks.controller.saveTargets(
                await parse(PlanTargetsSaveRequestDto, PROD_BODY),
                requestOf(),
            ),
        ).rejects.toThrow('Битрикс недоступен');
        expect(mocks.journal.record).not.toHaveBeenCalled();
    });

    it('выключено: сбой базы в учёте планов по дням (countNorms) — сохранение проходит, warn и тревога', async () => {
        const mocks = makeController({ norms: new Error('db down') });

        await expect(
            mocks.controller.saveTargets(
                await parse(PlanTargetsSaveRequestDto, PROD_BODY),
                requestOf(),
            ),
        ).resolves.toEqual({ updatedUsers: 1 });
        expect(mocks.batchUpdate).toHaveBeenCalled();
        const alert = mocks.warn.mock.calls.find(call =>
            String(call[0]).includes('журнал планов по дням не записан'),
        );
        expect(alert?.[1]).toEqual({ telegram: true, domain: DOMAIN });
    });

    it('выключено: сбой записи журнала или снятия отметки переноса — сохранение проходит как на проде, warn и тревога', async () => {
        const journalDown = makeController({ norms: 4 });
        journalDown.journal.record.mockImplementation(() =>
            Promise.reject(new Error('insert failed')),
        );
        await expect(
            journalDown.controller.saveTargets(
                await parse(PlanTargetsSaveRequestDto, PROD_BODY),
                requestOf(),
            ),
        ).resolves.toEqual({ updatedUsers: 1 });
        expect(journalDown.batchUpdate).toHaveBeenCalled();
        expect(
            journalDown.warn.mock.calls.find(call =>
                String(call[0]).includes('insert failed'),
            )?.[1],
        ).toEqual({ telegram: true, domain: DOMAIN });
        jest.restoreAllMocks();

        const markDown = makeController({ norms: 0 });
        markDown.sync.resetImportMark.mockRejectedValue(new Error('db down'));
        await expect(
            markDown.controller.saveTargets(
                await parse(PlanTargetsSaveRequestDto, PROD_BODY),
                requestOf(),
            ),
        ).resolves.toEqual({ updatedUsers: 1 });
        expect(
            markDown.warn.mock.calls.find(call =>
                String(call[0]).includes('db down'),
            )?.[1],
        ).toEqual({ telegram: true, domain: DOMAIN });
    });

    it('выключено, норм нет — журнала нет; отметка прошлого переноса снимается (следующее включение перенесёт поля)', async () => {
        const mocks = makeController({ norms: 0 });

        await mocks.controller.saveTargets(
            await parse(PlanTargetsSaveRequestDto, PROD_BODY),
            requestOf(),
        );

        expect(mocks.sync.resetImportMark).toHaveBeenCalledWith(DOMAIN, 7n);
        expect(mocks.journal.record).not.toHaveBeenCalled();
        expect(mocks.batchUpdate).toHaveBeenCalled();
    });

    it('включено — поля напрямую не пишутся: журнал → применение (portalReady) → зеркало в очередь', async () => {
        const mocks = makeController({ plansByDay: true });

        await expect(
            mocks.controller.saveTargets(
                await parse(PlanTargetsSaveRequestDto, PROD_BODY),
                requestOf(),
            ),
        ).resolves.toEqual({ updatedUsers: 1 });

        expect(mocks.order).toEqual(['journal', 'portalReady']);
        expect(mocks.journal.record).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            expect.any(Array),
            null,
        );
        expect(mocks.mirrors.enqueue).toHaveBeenCalledWith(DOMAIN, 'targets');
        expect(mocks.batchUpdate).not.toHaveBeenCalled();
        expect(mocks.pbx.init).not.toHaveBeenCalled();
    });

    it('автор журнала — requesterUserId, только если он совпал с пользователем сессии (request.user); иначе null', async () => {
        const body = { ...PROD_BODY, requesterUserId: '447' };
        const matched = makeController({ plansByDay: true });
        await matched.controller.saveTargets(
            await parse(PlanTargetsSaveRequestDto, body),
            requestOf('447'),
        );
        expect(matched.journal.record).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            expect.any(Array),
            447,
        );

        // Режим report: ключа нет или он чужой — guard пропустил, user не положен.
        for (const request of [requestOf(), requestOf('9')]) {
            const foreign = makeController({ plansByDay: true });
            await foreign.controller.saveTargets(
                await parse(PlanTargetsSaveRequestDto, body),
                request,
            );
            expect(foreign.journal.record).toHaveBeenCalledWith(
                DOMAIN,
                7n,
                expect.any(Array),
                null,
            );
        }
    });

    it('смена периода в конфиге при планах по дням — зеркало портала; при том же периоде — нет', async () => {
        const on = makeController({ plansByDay: true });
        await on.controller.saveConfig(
            { domain: DOMAIN, config: configOf(PLAN_PERIOD_TYPE.quarter) },
            requestOf(),
        );
        expect(on.mirrors.enqueue).toHaveBeenCalledWith(DOMAIN, 'config');
        expect(on.journal.record).not.toHaveBeenCalled();

        const same = makeController({ plansByDay: true });
        await same.controller.saveConfig(
            { domain: DOMAIN, config: configOf(PLAN_PERIOD_TYPE.month) },
            requestOf(),
        );
        expect(same.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('смена периода при выключенных планах и уже заведённых нормах — текущие значения полей ростера в журнал с новым периодом (пустые — нет)', async () => {
        const mocks = makeController({ norms: 3 });

        await mocks.controller.saveConfig(
            {
                domain: DOMAIN,
                requesterUserId: '447',
                config: configOf(PLAN_PERIOD_TYPE.quarter),
            },
            requestOf('447'),
        );

        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
        expect(mocks.roster.rosterOf).toHaveBeenCalledWith(DOMAIN, 7n);
        expect(mocks.bitrix.api.call).toHaveBeenCalledWith(
            'user.get',
            expect.objectContaining({ FILTER: { '=ID': ['25', '31'] } }),
        );
        expect(mocks.journal.record).toHaveBeenCalledWith(
            DOMAIN,
            7n,
            [{ userId: 25, code: CALLS, value: 30 }],
            447,
        );
    });

    it('смена периода при выключенных планах без норм — журнала нет, Битрикс не читается (как прод)', async () => {
        const mocks = makeController({ norms: 0 });

        await mocks.controller.saveConfig(
            { domain: DOMAIN, config: configOf(PLAN_PERIOD_TYPE.quarter) },
            requestOf(),
        );

        expect(mocks.journal.record).not.toHaveBeenCalled();
        expect(mocks.pbx.init).not.toHaveBeenCalled();
        expect(mocks.mirrors.enqueue).not.toHaveBeenCalled();
    });

    it('смена периода при выключенных планах: сбой учёта — конфиг сохранён, warn и тревога', async () => {
        const mocks = makeController({ norms: new Error('db down') });

        await expect(
            mocks.controller.saveConfig(
                { domain: DOMAIN, config: configOf(PLAN_PERIOD_TYPE.quarter) },
                requestOf(),
            ),
        ).resolves.toBeDefined();
        expect(mocks.config.saveConfig).toHaveBeenCalled();
        const alert = mocks.warn.mock.calls.find(call =>
            String(call[0]).includes('не записана в журнал'),
        );
        expect(alert?.[1]).toEqual({ telegram: true, domain: DOMAIN });
    });
});
