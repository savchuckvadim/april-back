import { Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx/pbx.service';
import { AppCacheService } from '@lib/app-cache';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import {
    fallbackWorkingHours,
    PortalWorkingHoursService,
} from '@lib/portal-working-hours';
import { ETimeZone } from '@lib/shared/lib/date';
import { TmcRequestWatchService } from '../services/tmc-request-watch.service';
import { TmcRequestWatchOptions } from '../services/tmc-watch.types';

/**
 * Присмотр за заявками ТМЦ: отклонённые, ждущие и отставшие сделки.
 * Битрикс и кэш — моки, «сейчас» передаётся явно.
 */
const DOMAIN = 'gsr.bitrix24.ru';
/** Вторник, 12:00 по Москве. */
const NOW = new Date('2026-09-01T09:00:00.000Z');
const OWNER = 187;
const MANAGER = 35;
const TMC = 611;
const DEAL = 900;

type Row = Record<string, unknown>;

const STAGES = [
    { id: 27, code: 'rpa_pres_owner', name: 'Руководитель' },
    { id: 29, code: 'rpa_pres_manager', name: 'Менеджер' },
    { id: 35, code: 'rpa_pres_success', name: 'Утверждено' },
    { id: 37, code: 'rpa_pres_fail', name: 'Отклонено' },
];

const TMC_CATEGORY = {
    code: 'tmc_base',
    bitrixId: '103',
    stages: [
        { code: 'sales_tmc_pending', bitrixId: 'PENDING' },
        { code: 'sales_tmc_pres_in_progress', bitrixId: 'IN_PROGRESS' },
        { code: 'sales_tmc_success', bitrixId: 'PRES_PLAN' },
        { code: 'sales_tmc_success', bitrixId: 'WON' },
        { code: 'sales_tmc_noresult', bitrixId: 'APOLOGY' },
    ],
};

const request = (over: Row = {}): Row => ({
    id: 1300,
    stageId: 27,
    movedTime: '2026-09-01T11:00:00+03:00',
    movedBy: OWNER,
    UF_NEXT_PRES_PLAN_DATE: '2026-09-04T15:00:00+03:00',
    UF_LAST_PRES_PLAN_RESPONSIBLE: TMC,
    UF_LAST_PRES_DONE_RESPONSIBLE: MANAGER,
    UF_OWNER_OP: OWNER,
    UF_RPA_CRM_COMPANY: 431,
    UF_RPA_CRM_TMC_DEAL: DEAL,
    UF_RPA_OWNER_COMMENT: ['Клиент уже в работе'],
    ...over,
});

interface Setup {
    items?: Row[];
    dealStage?: string;
    openTask?: number | null;
    /** Сделки ТМЦ в «Презентация назначена». */
    planned?: Row[];
    /** Закрытые презентации. */
    closed?: Row[];
    /** Открытые презентации компании. */
    openPresentations?: Row[];
    options?: Partial<TmcRequestWatchOptions>;
    dealUpdateFails?: boolean;
}

const make = (setup: Setup = {}) => {
    const cache = new Map<string, unknown>();
    const items = setup.items ?? [];
    const calls = {
        dealUpdate: jest.fn<Promise<unknown>, [number, Row]>(() =>
            setup.dealUpdateFails
                ? Promise.reject(new Error('портал недоступен'))
                : Promise.resolve({ result: true }),
        ),
        taskAdd: jest.fn<Promise<unknown>, [Row]>(() => Promise.resolve({})),
        taskUpdate: jest.fn<Promise<unknown>, [number, Row]>(() =>
            Promise.resolve({}),
        ),
        notify: jest.fn<
            Promise<unknown>,
            [{ USER_ID: number; MESSAGE: string }]
        >(() => Promise.resolve({})),
        itemUpdate: jest.fn<Promise<unknown>, [number, string, Row]>(() =>
            Promise.resolve({}),
        ),
    };
    const bitrix = {
        rpaStage: {
            listForType: () => Promise.resolve({ result: { stages: STAGES } }),
        },
        rpaItem: {
            list: ({ filter }: { filter: Row }) =>
                Promise.resolve({
                    result: {
                        items: items.filter(item =>
                            filter.stageId === undefined
                                ? true
                                : item.stageId === filter.stageId,
                        ),
                    },
                }),
        },
        deal: {
            get: () =>
                Promise.resolve({
                    result: {
                        ID: DEAL,
                        TITLE: 'ТМЦ: Ромашка',
                        STAGE_ID: setup.dealStage ?? 'C103:IN_PROGRESS',
                        ASSIGNED_BY_ID: TMC,
                    },
                }),
            all: (filter: Row) =>
                Promise.resolve(
                    ('@ID' in filter ? setup.closed : setup.planned) ?? [],
                ),
            getList: () =>
                Promise.resolve({ result: setup.openPresentations ?? [] }),
            update: calls.dealUpdate,
        },
        task: {
            getList: () =>
                Promise.resolve({
                    result: {
                        tasks: setup.openTask ? [{ id: setup.openTask }] : [],
                    },
                }),
            add: calls.taskAdd,
            update: calls.taskUpdate,
        },
        item: {
            listAll: () =>
                Promise.resolve([
                    { id: 77, stageId: 'DT:NEW', ufTmcDeal: DEAL },
                ]),
            update: calls.itemUpdate,
        },
        imNotify: { systemAdd: calls.notify },
        timeline: { addTimelineComment: () => Promise.resolve({}) },
    };
    const portal = {
        getTimezone: () => ETimeZone.EUROPE_MOSCOW,
        getRpaByCode: () => ({ bitrixId: 7 }),
        getRpaFieldBitrixIdByCode: (_rpa: string, code: string) =>
            `UF_${code.toUpperCase()}`,
        getDealCategoryByCode: () => TMC_CATEGORY,
        getEntityFieldByCode: () => undefined,
        getSalesTaskGroupId: () => 12,
    };
    const service = new TmcRequestWatchService(
        {
            init: () => Promise.resolve({ bitrix, PortalModel: portal }),
        } as unknown as PBXService,
        {
            resolve: () =>
                Promise.resolve({
                    hours: fallbackWorkingHours(),
                    timezone: ETimeZone.EUROPE_MOSCOW,
                }),
        } as unknown as PortalWorkingHoursService,
        {
            resolveInfo: () =>
                Promise.resolve({
                    entityTypeId: 1040,
                    stageIdByCode: {
                        pres_new: 'DT:NEW',
                        pres_rejected: 'DT:REJECTED',
                    },
                    ufKeyByCode: { PRES_TMC_DEAL: 'ufTmcDeal' },
                    fieldByCode: {},
                }),
        } as unknown as PbxPresentationSmartService,
        {
            get: ({ key }: { key: string }) =>
                Promise.resolve(cache.get(key) ?? null),
            set: ({ key, data }: { key: string; data: unknown }) => {
                cache.set(key, data);
                return Promise.resolve({});
            },
        } as unknown as AppCacheService,
    );
    const run = (now: Date = NOW) =>
        service.runForDomain(
            DOMAIN,
            {
                dryRun: false,
                lookbackHours: 72,
                maxPerRun: 20,
                ...setup.options,
            },
            now,
        );
    return { run, ...calls };
};

beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
});
afterEach(() => jest.restoreAllMocks());

describe('отклонённая заявка', () => {
    const rejected = request({ stageId: 37 });

    it('сделка в «Перенос», задача-презентация становится звонком, сотрудник ТМЦ уведомлён', async () => {
        const h = make({ items: [rejected], openTask: 555 });

        const result = await h.run();

        expect(result).toMatchObject({ rejected: 1, warnings: [] });
        expect(h.dealUpdate).toHaveBeenCalledWith(DEAL, {
            STAGE_ID: 'C103:PENDING',
        });
        const [taskId, fields] = h.taskUpdate.mock.calls[0];
        expect(taskId).toBe(555);
        expect(fields.TITLE).toMatch(/^Звонок {2}Заявка на презентацию/);
        expect(fields.UF_TASK_EVENT_COMMENT).toContain('Клиент уже в работе');
        expect(h.taskAdd).not.toHaveBeenCalled();
        expect(h.notify.mock.calls.map(([m]) => m.USER_ID)).toEqual([TMC]);
        expect(h.itemUpdate).toHaveBeenCalledWith(77, '1040', {
            stageId: 'DT:REJECTED',
        });
    });

    it('открытой задачи нет — создаётся новая на сотрудника ТМЦ', async () => {
        const h = make({ items: [rejected] });
        await h.run();
        expect(h.taskAdd.mock.calls[0][0]).toMatchObject({
            RESPONSIBLE_ID: TMC,
            CREATED_BY: OWNER,
            GROUP_ID: 12,
            UF_CRM_TASK: ['D_900', 'CO_431'],
        });
    });

    it('сделка уже ушла из рассмотрения — повторно не обрабатываем', async () => {
        const h = make({ items: [rejected], dealStage: 'C103:PENDING' });
        expect((await h.run()).rejected).toBe(0);
        expect(h.taskAdd).not.toHaveBeenCalled();
    });

    it('по сделке уже подана новая заявка — прошлое отклонение не трогаем', async () => {
        const h = make({ items: [rejected, request({ id: 1301 })] });
        expect((await h.run()).rejected).toBe(0);
        expect(h.dealUpdate).not.toHaveBeenCalled();
    });

    it('сделка не обновилась — следующий тик вторую задачу не ставит', async () => {
        const h = make({ items: [rejected], dealUpdateFails: true });
        const first = await h.run();
        await h.run();
        expect(first.warnings).toHaveLength(1);
        expect(h.dealUpdate).toHaveBeenCalledTimes(2);
        expect(h.taskAdd).toHaveBeenCalledTimes(1);
    });

    it('холостой ход считает, но портал не меняет', async () => {
        const h = make({ items: [rejected], options: { dryRun: true } });
        expect((await h.run()).rejected).toBe(1);
        for (const call of [h.dealUpdate, h.taskAdd, h.notify, h.itemUpdate]) {
            expect(call).not.toHaveBeenCalled();
        }
    });
});

describe('ждущая заявка', () => {
    const recipients = (h: ReturnType<typeof make>) =>
        h.notify.mock.calls.map(([message]) => message.USER_ID);

    it('меньше рабочего дня и презентация не скоро — молчим', async () => {
        const h = make({ items: [request()] });
        expect((await h.run()).reminded).toBe(0);
    });

    it('ждёт рабочий день — один раз руководителю и сотруднику ТМЦ', async () => {
        const h = make({
            items: [request({ movedTime: '2026-08-31T10:00:00+03:00' })],
        });
        await h.run();
        await h.run();
        expect(recipients(h)).toEqual([OWNER, TMC]);
    });

    it('на стадии менеджера напоминание получает менеджер', async () => {
        const h = make({
            items: [
                request({
                    stageId: 29,
                    movedTime: '2026-08-31T10:00:00+03:00',
                }),
            ],
        });
        await h.run();
        expect(recipients(h)).toEqual([MANAGER, TMC]);
    });

    it('выходные рабочим днём не считаются', async () => {
        const h = make({
            // Пятница, 16:00 → воскресенье.
            items: [request({ movedTime: '2026-08-28T16:00:00+03:00' })],
        });
        await h.run(new Date('2026-08-30T09:00:00.000Z'));
        expect(h.notify).not.toHaveBeenCalled();
    });

    it('до презентации меньше трёх часов — напоминаем сразу', async () => {
        const h = make({
            items: [
                request({
                    UF_NEXT_PRES_PLAN_DATE: '2026-09-01T14:00:00+03:00',
                }),
            ],
        });
        await h.run();
        expect(recipients(h)).toEqual([OWNER, TMC]);
        expect(h.notify.mock.calls[0][0].MESSAGE).toContain(
            'Презентация скоро',
        );
    });
});

describe('сделка ТМЦ отстала от презентации', () => {
    const planned = [
        { ID: DEAL, COMPANY_ID: 431, UF_CRM_TO_PRESENTATION_SALES: '700' },
    ];
    const closed = (semantic: string) => [
        { ID: '700', STAGE_SEMANTIC_ID: semantic, CATEGORY_ID: '101' },
    ];

    it('проведена — «Презентация проведена»', async () => {
        const h = make({ planned, closed: closed('S') });
        expect((await h.run()).caughtUp).toBe(1);
        expect(h.dealUpdate).toHaveBeenCalledWith(DEAL, {
            STAGE_ID: 'C103:WON',
        });
    });

    it('сорвана и другой нет — «Презентация не состоялась»', async () => {
        const h = make({ planned, closed: closed('F') });
        await h.run();
        expect(h.dealUpdate).toHaveBeenCalledWith(DEAL, {
            STAGE_ID: 'C103:APOLOGY',
        });
    });

    it('сорвана, но открыта другая (перенос) или ещё не закрыта — не трогаем', async () => {
        const moved = make({
            planned,
            closed: closed('F'),
            openPresentations: [{ ID: '701' }],
        });
        const active = make({ planned });
        await moved.run();
        await active.run();
        expect(moved.dealUpdate).not.toHaveBeenCalled();
        expect(active.dealUpdate).not.toHaveBeenCalled();
    });
});
