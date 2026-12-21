import { DeferredBatchRunner } from '../services/deferred-batch.runner';
import { EnumDeferredFlowStepKind } from '../dto/event-report-deferred.dto';
import { EventReportContext } from '../../event-report/services/context/event-report.context';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';

/**
 * Батчевая часть досылки: КАКОЙ сервис исполняет какой вид шага и что
 * попадает (а что НЕ попадает) в батч.
 *
 * Доменные flow-сервисы замоканы: здесь проверяется не бизнес-логика
 * движений сделок (её покрывают спеки самих сервисов), а раскрой шагов по
 * исполнителям, изоляция падений и — главное — отсутствие команд ЯДРА:
 * карточку клиента, задачу и историю в этой ручке уже исполнил браузер, и
 * их повтор был бы вторым отчётом по одному событию.
 */

/** Что каждый мок положил в батч — по этому списку судим о раскрое. */
const queued: string[] = [];

/** Обновление существующей основной, которое «собрал» deal-композит. */
const mockBaseDealUpdate: { value: unknown } = { value: null };

jest.mock(
    '../../event-report/services/deal/event-report-deal-flow.service',
    () => ({
        EventReportDealFlowService: class {
            constructor(
                private readonly bitrix: {
                    batch: { deal: { update(cmd: string): void } };
                },
            ) {}
            queue(): Record<string, unknown> {
                // Композит: база + презентация + ХО + ТМЦ одной связкой.
                this.bitrix.batch.deal.update('update_base_deal_10');
                this.bitrix.batch.deal.update('update_pres_deal_11');
                this.bitrix.batch.deal.update('update_xo_deal_12');
                return {
                    baseDealId: '10',
                    newPlanPresDealId: '$result[set_pres_deal]',
                    newUnplannedPresDealId: null,
                    baseDealUpdate: mockBaseDealUpdate.value,
                };
            }
        },
    }),
);
jest.mock(
    '../../event-report/services/deal/sales-presentation-deal.service',
    () => ({
        SalesPresentationDealService: class {
            constructor(
                private readonly bitrix: {
                    batch: { deal: { update(cmd: string): void } };
                },
            ) {}
            queue(_ctx: unknown, baseDealId: string | null) {
                queued.push(`pres-only:${String(baseDealId)}`);
                this.bitrix.batch.deal.update('update_pres_deal_11');
                return {
                    newPlanPresDealId: null,
                    newUnplannedPresDealId: null,
                };
            }
        },
    }),
);
jest.mock('../../event-report/services/deal/sales-xo-deal.service', () => ({
    SalesXoDealService: class {
        constructor(
            private readonly bitrix: {
                batch: { deal: { update(cmd: string): void } };
            },
        ) {}
        queue(): void {
            queued.push('xo-only');
            this.bitrix.batch.deal.update('update_xo_deal_12');
        }
    },
}));
jest.mock(
    '../../event-report/services/kpi-list/event-report-kpi-flow.service',
    () => ({
        EventReportKpiFlowService: class {
            constructor(
                private readonly bitrix: {
                    batch: { listItem: { add(cmd: string): void } };
                },
            ) {}
            flushDeferredUnique(): Promise<void> {
                return Promise.resolve();
            }
            queue(
                _ctx: unknown,
                _deals: unknown,
                buffer: { queue(fn: () => void): void },
            ): Promise<unknown[]> {
                queued.push('kpi');
                buffer.queue(() =>
                    this.bitrix.batch.listItem.add('add_list_item_kpi_1'),
                );
                return Promise.resolve([]);
            }
        },
    }),
);

/** Фейковый Битрикс: пишет ключи команд и отдаёт заданный ответ батча. */
const makeBitrix = (chunk?: IBitrixBatchResponseResult) => {
    const commands: string[] = [];
    const record =
        (prefix: string) =>
        (cmd: string): void => {
            commands.push(`${prefix}:${cmd}`);
        };
    const batch = {
        deal: { update: record('deal.update'), set: record('deal.set') },
        company: { update: record('company.update') },
        lead: { update: record('lead.update') },
        task: {
            add: record('task.add'),
            update: record('task.update'),
            complete: record('task.complete'),
            commentAdd: record('task.commentAdd'),
        },
        timeline: { addTimelineComment: record('timeline.comment') },
        listItem: { add: record('listItem.add') },
    };
    const calls: number[] = [];

    return {
        commands,
        calls,
        bitrix: {
            batch,
            api: {
                callBatchWithConcurrency: (
                    concurrency: number,
                ): Promise<IBitrixBatchResponseResult[]> => {
                    calls.push(concurrency);
                    return Promise.resolve(chunk ? [chunk] : []);
                },
            },
        } as unknown as BitrixService,
    };
};

const okChunk = (): IBitrixBatchResponseResult =>
    ({
        result: { update_pres_deal_11: true, add_list_item_kpi_1: 5 },
        result_error: [],
        result_total: [],
        result_next: [],
    }) as unknown as IBitrixBatchResponseResult;

const deniedChunk = (cmd: string): IBitrixBatchResponseResult =>
    ({
        result: { update_pres_deal_11: true },
        result_error: {
            [cmd]: {
                error: 'ACCESS_DENIED',
                error_description: 'Access denied',
            },
        },
        result_total: [],
        result_next: [],
    }) as unknown as IBitrixBatchResponseResult;

const makeCtx = (overrides: Record<string, unknown> = {}) =>
    ({
        domain: 'portal.bitrix24.ru',
        isDealFlow: true,
        currentBaseDeal: { ID: '10' },
        ...overrides,
    }) as unknown as EventReportContext;

const portal = {} as unknown as PortalModel;

describe('DeferredBatchRunner — раскрой батчевых шагов по исполнителям', () => {
    beforeEach(() => {
        queued.length = 0;
        mockBaseDealUpdate.value = null;
    });

    /*
     * Основная сделка пишется своей пачкой после основной (17.12.2026).
     * Не обновилась — шаги сделок презентаций и ХО НЕ падают: их пачка уже
     * записана, повтор композита дал бы дубли (сделка-презентация без
     * дедупа); об отказе сообщает тревога писателя.
     */
    describe('основная сделка своей пачкой', () => {
        const sqlChunk = {
            result: {},
            result_error: {
                update_base_deal_10: {
                    error: 'ERROR_CORE',
                    error_description: 'SQL query error!',
                },
            },
        } as unknown as IBitrixBatchResponseResult;

        const run = async (writeAnswer: IBitrixBatchResponseResult) => {
            mockBaseDealUpdate.value = {
                dealId: 10,
                fields: { STAGE_ID: 'C31:PRESENTATION' },
                survey: [],
            };
            const { bitrix, commands } = makeBitrix(okChunk());
            const api = (bitrix as unknown as { api: Record<string, unknown> })
                .api;
            let call = 0;
            api.callBatchWithConcurrency = (): Promise<
                IBitrixBatchResponseResult[]
            > => Promise.resolve(call++ === 0 ? [okChunk()] : [writeAnswer]);
            const outcome = await new DeferredBatchRunner(bitrix, portal).run(
                makeCtx(),
                new Set([
                    EnumDeferredFlowStepKind.presDeals,
                    EnumDeferredFlowStepKind.xoDeals,
                ]),
            );
            return { outcome, commands, calls: call };
        };

        it('записалась — шаги исполнены, запись отдельной пачкой', async () => {
            const { outcome, calls, commands } = await run(okChunk());

            expect(calls).toBe(2);
            expect(
                commands.filter(
                    cmd => cmd === 'deal.update:update_base_deal_10',
                ),
            ).toHaveLength(2);
            expect(outcome.failures.size).toBe(0);
        });

        it('не записалась — шаги сделок презентаций и ХО не падают (без повтора композита и дублей)', async () => {
            const { outcome, calls } = await run(sqlChunk);

            expect(calls).toBeGreaterThan(1);
            expect(
                outcome.failures.has(EnumDeferredFlowStepKind.presDeals),
            ).toBe(false);
            expect(outcome.failures.has(EnumDeferredFlowStepKind.xoDeals)).toBe(
                false,
            );
        });
    });

    it('пустой набор видов — в Битрикс не ходим вовсе', async () => {
        const { bitrix, calls } = makeBitrix();

        const outcome = await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set(),
        );

        expect(calls).toHaveLength(0);
        expect(outcome.commandsCount).toBe(0);
        expect(outcome.failures.size).toBe(0);
    });

    it('оба вида сделок — весь deal-композит одним сервисом ($result-чейнинг цел)', async () => {
        const { bitrix, commands } = makeBitrix(okChunk());

        const outcome = await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([
                EnumDeferredFlowStepKind.presDeals,
                EnumDeferredFlowStepKind.xoDeals,
            ]),
        );

        expect(commands).toEqual([
            'deal.update:update_base_deal_10',
            'deal.update:update_pres_deal_11',
            'deal.update:update_xo_deal_12',
        ]);
        // Одиночные сервисы воронок не звались — композит неделим.
        expect(queued).toEqual([]);
        expect(outcome.deals.baseDealId).toBe('10');
        expect(outcome.failures.size).toBe(0);
    });

    it('только «ХО» (тонкий раскрой) — работает сервис своей воронки, композит не трогаем', async () => {
        const { bitrix, commands } = makeBitrix(okChunk());

        await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([EnumDeferredFlowStepKind.xoDeals]),
        );

        expect(queued).toEqual(['xo-only']);
        expect(commands).toEqual(['deal.update:update_xo_deal_12']);
    });

    it('только «Презентации» — базовая сделка берётся из контекста реальным id', async () => {
        const { bitrix } = makeBitrix(okChunk());

        await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([EnumDeferredFlowStepKind.presDeals]),
        );

        expect(queued).toEqual(['pres-only:10']);
    });

    it('KPI исполняется своим сервисом через групповой буфер', async () => {
        const { bitrix, commands, calls } = makeBitrix(okChunk());

        const outcome = await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([EnumDeferredFlowStepKind.kpi]),
        );

        expect(queued).toEqual(['kpi']);
        expect(commands).toEqual(['listItem.add:add_list_item_kpi_1']);
        // flush буфера + хвостовой вызов: ответ склеивается из ОБОИХ
        // источников (фейк отдаёт свой чанк каждому — отсюда 2×2 команды).
        expect(calls).toEqual([1, 1]);
        expect(outcome.batchResults).toHaveLength(2);
        expect(outcome.commandsCount).toBe(4);
    });

    it('ЯДРО не исполняется: ни карточки, ни задачи, ни истории в батче', async () => {
        const { bitrix, commands } = makeBitrix(okChunk());

        await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([
                EnumDeferredFlowStepKind.presDeals,
                EnumDeferredFlowStepKind.xoDeals,
                EnumDeferredFlowStepKind.kpi,
            ]),
        );

        expect(
            commands.filter(
                cmd =>
                    cmd.startsWith('company.') ||
                    cmd.startsWith('lead.') ||
                    cmd.startsWith('task.') ||
                    cmd.startsWith('timeline.'),
            ),
        ).toEqual([]);
    });

    it('ACCESS_DENIED на команде «ХО» валит только этот шаг — KPI и «Презентации» исполнены', async () => {
        const { bitrix } = makeBitrix(deniedChunk('update_xo_deal_12'));

        const outcome = await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([
                EnumDeferredFlowStepKind.presDeals,
                EnumDeferredFlowStepKind.xoDeals,
                EnumDeferredFlowStepKind.kpi,
            ]),
        );

        expect([...outcome.failures.keys()]).toEqual([
            EnumDeferredFlowStepKind.xoDeals,
        ]);
        expect(
            outcome.failures.get(EnumDeferredFlowStepKind.xoDeals),
        ).toContain('ACCESS_DENIED');
    });

    it('упавший HTTP батча помечает все батчевые шаги, ответ не теряется', async () => {
        const { bitrix } = makeBitrix();
        (
            bitrix as unknown as {
                api: { callBatchWithConcurrency: () => Promise<never> };
            }
        ).api.callBatchWithConcurrency = () =>
            Promise.reject(new Error('битрикс недоступен'));

        const outcome = await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([
                EnumDeferredFlowStepKind.presDeals,
                EnumDeferredFlowStepKind.xoDeals,
            ]),
        );

        expect([...outcome.failures.keys()].sort()).toEqual([
            EnumDeferredFlowStepKind.presDeals,
            EnumDeferredFlowStepKind.xoDeals,
        ]);
        expect(outcome.commandsCount).toBe(0);
    });

    /*
     * Библиотека бросает на упавшем чанке только в строгом режиме; без него
     * — «Skipping failed batch» и пустой ответ. Досылка звала нестрого, и
     * `catch` выше не срабатывал никогда: шаги уходили «исполненными».
     */
    it('чанк не выполнен — пачка строгая, батчевые шаги честно падают', async () => {
        const { bitrix } = makeBitrix(okChunk());
        const strict: boolean[] = [];
        (
            bitrix as unknown as {
                api: {
                    callBatchWithConcurrency: (
                        limit: number,
                        options?: { strict?: boolean },
                    ) => Promise<IBitrixBatchResponseResult[]>;
                };
            }
        ).api.callBatchWithConcurrency = (_limit, options) => {
            strict.push(options?.strict === true);
            return options?.strict
                ? Promise.reject(
                      new Error('Request failed with status code 500'),
                  )
                : Promise.resolve([]);
        };

        const outcome = await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([
                EnumDeferredFlowStepKind.presDeals,
                EnumDeferredFlowStepKind.xoDeals,
                EnumDeferredFlowStepKind.kpi,
            ]),
        );

        // Упал flush буфера KPI — хвостовой вызов уже не делался.
        expect(strict).toEqual([true]);
        expect([...outcome.failures.keys()].sort()).toEqual(
            [
                EnumDeferredFlowStepKind.kpi,
                EnumDeferredFlowStepKind.presDeals,
                EnumDeferredFlowStepKind.xoDeals,
            ].sort(),
        );
        expect(outcome.failures.get(EnumDeferredFlowStepKind.kpi)).toContain(
            'status code 500',
        );
        expect(outcome.commandsCount).toBe(0);
    });

    it('без KPI пачку уносит хвостовой вызов — и он тоже строгий', async () => {
        const { bitrix } = makeBitrix(okChunk());
        const options: unknown[] = [];
        (
            bitrix as unknown as {
                api: {
                    callBatchWithConcurrency: (
                        limit: number,
                        opts?: unknown,
                    ) => Promise<IBitrixBatchResponseResult[]>;
                };
            }
        ).api.callBatchWithConcurrency = (_limit, opts) => {
            options.push(opts);
            return Promise.resolve([okChunk()]);
        };

        const outcome = await new DeferredBatchRunner(bitrix, portal).run(
            makeCtx(),
            new Set([EnumDeferredFlowStepKind.xoDeals]),
        );

        expect(options).toEqual([{ strict: true }]);
        expect(outcome.failures.size).toBe(0);
    });
});
