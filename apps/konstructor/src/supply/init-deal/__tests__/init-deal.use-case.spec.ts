import { Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { OrkHistoryBxListService } from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { InitDealUseCase } from '../init-deal.use-case';
import { InitDealDto } from '../dto/init-deal.dto';
import { CopyComplectVariantsService } from '../services/copy-complect-variants.service';
import { CopyInnerDealService } from '../services/copy-inner-deal.service';
import { InitDealProgressStore } from '../services/init-deal-progress.store';
import { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import {
    emptyInitDealProgress,
    InitDealProgress,
} from '../lib/init-deal-progress';

/**
 * Идемпотентность создания сервисной сделки: повтор джобы, второй вызов
 * робота и подстраховка доделывают незаконченное и второй сделки не
 * создают. Битрикс, PortalModel и журнал — на моках; журнал хранится в
 * памяти между прогонами, заявка — объектом, который правит rpa.item.update.
 */

const TYPE = 9;
const ITEM = 42;
const DOMAIN = 'test.bitrix24.ru';
const NEW_DEAL = 501;
const BASE_DEAL = 200;

const F = (code: string): string => `UF_RPA_${TYPE}_${code.toUpperCase()}`;
/** Отметка, как её пишет сервер: дата-время портала. */
const STAMP = /^\d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d$/;
const QUEUED = F('rpa_init_deal_queued_at');
const SERVICE_DEAL = F('rpa_service_deal_id');
const DONE = F('rpa_init_deal_done_at');

const dto: InitDealDto = {
    auth: { domain: DOMAIN },
    document_id: ['rpa', 'Item', `${TYPE}:${ITEM}`],
    flow: 'supply',
};

interface HarnessOptions {
    rpa?: Record<string, unknown>;
    journal?: InitDealProgress | null;
    /** Товарные строки новой сделки (проверка повтора). */
    dealRows?: unknown[];
    /** Живые сделки — для проверки «сделка из журнала жива». */
    aliveDeals?: number[];
    /** Сделки компании, созданные после начала создания. */
    createdDeals?: number[];
    /** Перезаключение: элемент смарта следующего периода и поля портала. */
    renewal?: {
        smartItem: Record<string, unknown>;
        /** Код поля смарта → ключ элемента. */
        smartFields: Record<string, string>;
        /** Код поля сделки → id поля без приставки. */
        dealFields: Record<string, string>;
        /** Код поля заявки → UF-имя. */
        rpaFields?: Record<string, string>;
        /** Слепок следующего периода или сбой его чтения. */
        snapshot: { rows: string } | Error | null;
    };
}

const SMART_ID = 901;
const fieldsOf = (codes: Record<string, string>, key: string) =>
    Object.entries(codes).map(([code, id]) => ({
        code,
        type: 'date',
        [key]: id,
    }));

const clone = <T>(value: T): T =>
    value === null || value === undefined
        ? value
        : (JSON.parse(JSON.stringify(value)) as T);

function harness(options: HarnessOptions = {}) {
    const rpa: Record<string, unknown> = {
        id: ITEM,
        [F('rpa_crm_company')]: 300,
        [F('rpa_crm_base_deal')]: BASE_DEAL,
        [F('manager_os')]: 77,
        [F('rpa_crm_contacts')]: [11],
        [QUEUED]: '01.12.2026 10:00:00',
        ...options.rpa,
    };
    let journal: InitDealProgress | null = clone(options.journal ?? null);

    const { renewal } = options;
    const portalModel = {
        getDeal: () => ({
            categories: [{ code: 'service_base', bitrixId: 5, stages: [] }],
            bitrixfields: fieldsOf(renewal?.dealFields ?? {}, 'bitrixId'),
        }),
        getRpaByCode: () => ({
            bitrixId: TYPE,
            entityTypeId: TYPE,
            bitrixfields: fieldsOf(renewal?.rpaFields ?? {}, 'bitrixId'),
        }),
        getRpaFieldBitrixIdByCode: (_rpa: string, code: string) => F(code),
        getSmartByType: (type: string) =>
            type === 'service_offer' && renewal
                ? {
                      entityTypeId: 1042,
                      crm: 'T412_',
                      bitrixfields: fieldsOf(
                          renewal.smartFields,
                          'bitrixCamelId',
                      ),
                  }
                : undefined,
        getTimezone: () => 'Europe/Moscow',
        getDealFieldBitrixIdByCode: (code: string) =>
            `UF_CRM_${code.toUpperCase()}`,
        getDealCategoryByCode: () => undefined,
        getDealStageByCode: () => undefined,
    };

    const apiCall = jest.fn(async (method: string) => {
        await Promise.resolve();
        if (method === 'crm.deal.productrows.get') {
            return { result: [{ ID: 1, PRODUCT_ID: 7 }] };
        }
        return { result: true };
    });
    const bitrix = {
        rpaItem: {
            get: jest.fn(async () => {
                await Promise.resolve();
                return { result: { item: { ...rpa } } };
            }),
            update: jest.fn(
                async (input: { fields: Record<string, unknown> }) => {
                    await Promise.resolve();
                    Object.assign(rpa, input.fields);
                    return { result: true };
                },
            ),
        },
        deal: {
            set: jest.fn(async () => {
                await Promise.resolve();
                return { result: NEW_DEAL };
            }),
            get: jest.fn(async () => {
                await Promise.resolve();
                return { result: {} };
            }),
            update: jest.fn(async () => {
                await Promise.resolve();
                return { result: true };
            }),
            getList: jest.fn(async (filter: Record<string, unknown>) => {
                await Promise.resolve();
                const ids =
                    'ID' in filter
                        ? (options.aliveDeals ?? []).filter(
                              id => id === filter.ID,
                          )
                        : (options.createdDeals ?? []);
                return { result: ids.map(ID => ({ ID })) };
            }),
        },
        api: { call: apiCall },
        rpaTimeline: { addComment: jest.fn(async () => Promise.resolve({})) },
        item: {
            get: jest.fn(async () => {
                await Promise.resolve();
                return { result: { item: renewal?.smartItem ?? {} } };
            }),
        },
        productRow: {
            list: jest.fn(async () => {
                await Promise.resolve();
                return { result: { productRows: options.dealRows ?? [] } };
            }),
            set: jest.fn(async () => Promise.resolve({ result: true })),
        },
        timeline: {
            addTimelineComment: jest.fn(async () => {
                await Promise.resolve();
                return { result: 1 };
            }),
        },
        company: { update: jest.fn(async () => Promise.resolve({})) },
        contact: { update: jest.fn(async () => Promise.resolve({})) },
    };

    const pbx = {
        init: jest.fn(async () => {
            await Promise.resolve();
            return { bitrix, PortalModel: portalModel };
        }),
    };
    const copyInnerDeal = {
        copyFromBaseDeal: jest.fn(async () => Promise.resolve(null)),
        copyFromServiceSmart: jest.fn(async () => Promise.resolve(null)),
    };
    const orkHistory = {
        setOrkHistoryBxListItem: jest.fn(async () => Promise.resolve({})),
    };
    const dispatcher = {
        dispatch: jest.fn(async () => Promise.resolve({})),
    };
    const store = {
        loadProgress: jest.fn(async () => {
            await Promise.resolve();
            return clone(journal);
        }),
        saveProgress: jest.fn(
            async (_domain: string, _ref: unknown, p: InitDealProgress) => {
                await Promise.resolve();
                journal = clone(p);
            },
        ),
    };

    const innerDeal = {
        findByServiceSmartId: jest.fn(async () => {
            await Promise.resolve();
            const snapshot = renewal?.snapshot ?? null;
            if (snapshot instanceof Error) throw snapshot;
            return snapshot;
        }),
    };

    const useCase = new InitDealUseCase(
        pbx as unknown as PBXService,
        copyInnerDeal as unknown as CopyInnerDealService,
        orkHistory as unknown as OrkHistoryBxListService,
        dispatcher as unknown as QueueDispatcherService,
        innerDeal as unknown as InnerDealService,
        store as unknown as InitDealProgressStore,
    );

    const rpaComments = () => bitrix.rpaTimeline.addComment.mock.calls.length;
    const productSets = () =>
        apiCall.mock.calls.filter(
            ([method]) => method === 'crm.deal.productrows.set',
        ).length;
    const orkDispatches = () =>
        dispatcher.dispatch.mock.calls.filter(
            call => (call as unknown[])[0] === QueueNames.SERVICE_ORK_TASKS,
        ).length;

    return {
        useCase,
        rpa,
        bitrix,
        copyInnerDeal,
        innerDeal,
        dispatcher,
        journal: () => journal,
        rpaComments,
        productSets,
        orkDispatches,
    };
}

/**
 * «Период в подарок» в форме заполнен, а в новой сделке пусто (gsr,
 * 31.12.2026): у смарта портала таких полей нет, у заявки тоже.
 */
describe('InitDealUseCase: поля следующего периода при перезаключении', () => {
    const renewalDto: InitDealDto = { ...dto, flow: 'renewal' };
    const rows = JSON.stringify({
        schemaVersion: 2,
        documents: {
            contractFields: {
                contract_present_start: '2027-01-01',
                contract_present_end: '2027-02-01',
                contract_start: '2020-01-01',
                no_such_field: 'x',
            },
        },
    });
    const renewal: NonNullable<HarnessOptions['renewal']> = {
        smartItem: { id: SMART_ID, ufCrm1Start: '2027-03-01' },
        smartFields: { contract_start: 'ufCrm1Start' },
        dealFields: {
            contract_start: 'START',
            contract_present_start: 'PRESENT_START',
            contract_present_end: 'PRESENT_END',
        },
        snapshot: { rows },
    };
    const run = async (over: Partial<typeof renewal> = {}, rpa = {}) => {
        const h = harness({
            rpa: { [F('service_offer_smart')]: SMART_ID, ...rpa },
            renewal: { ...renewal, ...over },
        });
        const result = await h.useCase.execute(renewalDto);
        const [values] = h.bitrix.deal.set.mock.calls[0] as unknown as [
            Record<string, unknown>,
        ];
        return { h, result, values };
    };

    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('поля без места на смарте берутся из слепка периода', async () => {
        const { h, result, values } = await run();

        expect(result).toEqual({ status: 'created', dealId: NEW_DEAL });
        expect(h.innerDeal.findByServiceSmartId).toHaveBeenCalledWith(
            DOMAIN,
            SMART_ID,
        );
        expect(values).toEqual(
            expect.objectContaining({
                UF_CRM_PRESENT_START: '2027-01-01',
                UF_CRM_PRESENT_END: '2027-02-01',
                // значение смарта слепок не перетирает
                UF_CRM_START: '2027-03-01',
            }),
        );
    });

    it('поле есть и заполнено в заявке: остаётся значение заявки', async () => {
        const { values } = await run(
            { rpaFields: { contract_present_start: 'UF_RPA_9_GIFT' } },
            { UF_RPA_9_GIFT: '2027-01-15' },
        );

        expect(values.UF_CRM_PRESENT_START).toBe('2027-01-15');
        expect(values.UF_CRM_PRESENT_END).toBe('2027-02-01');
    });

    it('поле установили на смарт позже и оно пустое: значение из слепка', async () => {
        const { values } = await run({
            smartItem: {
                id: SMART_ID,
                ufCrm1Start: '2027-03-01',
                ufCrm1PresentStart: null,
                ufCrm1PresentEnd: '2027-02-15',
            },
            smartFields: {
                contract_start: 'ufCrm1Start',
                contract_present_start: 'ufCrm1PresentStart',
                contract_present_end: 'ufCrm1PresentEnd',
            },
        });

        expect(values.UF_CRM_PRESENT_START).toBe('2027-01-01');
        // заполненное поле смарта слепок не перетирает
        expect(values.UF_CRM_PRESENT_END).toBe('2027-02-15');
    });

    it('слепок не прочитался: сделка создана без этих полей', async () => {
        const { result, values } = await run({
            snapshot: new Error('база недоступна'),
        });

        expect(result.status).toBe('created');
        expect(values).not.toHaveProperty('UF_CRM_PRESENT_START');
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('база недоступна'),
        );
    });

    it('вариантам передаётся элемент следующего периода: наборы лежат в его слепке', async () => {
        const copy = jest
            .spyOn(CopyComplectVariantsService.prototype, 'copy')
            .mockResolvedValue({
                found: 0,
                selected: 0,
                copied: 0,
                movedSourceIds: [],
                notMovedSourceIds: [],
            });
        await run();

        expect(copy).toHaveBeenCalledWith(
            DOMAIN,
            BASE_DEAL,
            NEW_DEAL,
            77,
            [],
            SMART_ID,
        );
    });

    it('поставка из отдела продаж: слепок периода не читается', async () => {
        const h = harness();

        await h.useCase.execute(dto);

        expect(h.innerDeal.findByServiceSmartId).not.toHaveBeenCalled();
    });
});

describe('InitDealUseCase: идемпотентность', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it('первый прогон: одна сделка, id в заявке, все шаги, «Сделка заведена»', async () => {
        const h = harness();

        const result = await h.useCase.execute(dto);

        expect(result).toEqual({ status: 'created', dealId: NEW_DEAL });
        expect(h.bitrix.deal.set).toHaveBeenCalledTimes(1);
        // без автоповтора библиотеки: повтор после таймаута создал бы дубль
        expect(h.bitrix.deal.set.mock.calls[0]).toEqual([
            expect.objectContaining({ CATEGORY_ID: 5, COMPANY_ID: '300' }),
            undefined,
            { retries: 0 },
        ]);
        expect(h.rpa[SERVICE_DEAL]).toBe(NEW_DEAL);
        expect(h.rpa[DONE]).toEqual(expect.stringMatching(STAMP));
        expect(h.rpaComments()).toBe(1);
        expect(h.bitrix.timeline.addTimelineComment).toHaveBeenCalledTimes(1);
        expect(h.productSets()).toBe(1);
        expect(h.copyInnerDeal.copyFromBaseDeal).toHaveBeenCalledWith(
            BASE_DEAL,
            NEW_DEAL,
            DOMAIN,
            77,
        );
        expect(h.orkDispatches()).toBe(1);
        const journal = h.journal();
        expect(journal?.dealId).toBe(NEW_DEAL);
        expect(journal?.doneAt).not.toBeNull();
        expect(journal?.steps['ork-tasks']?.state).toBe('done');
    });

    it('повторный вызов по заведённой заявке ничего не делает', async () => {
        const h = harness({
            rpa: {
                [SERVICE_DEAL]: String(NEW_DEAL),
                [DONE]: '01.12.2026 10:05:00',
            },
        });

        const result = await h.useCase.execute(dto);

        expect(result).toEqual({ status: 'already-done', dealId: NEW_DEAL });
        expect(h.bitrix.deal.set).not.toHaveBeenCalled();
        expect(h.bitrix.api.call).not.toHaveBeenCalled();
        expect(h.rpaComments()).toBe(0);
        expect(h.dispatcher.dispatch).not.toHaveBeenCalled();
        expect(h.bitrix.rpaItem.update).not.toHaveBeenCalled();
    });

    it('два вызова робота подряд — одна сделка, шаги по разу', async () => {
        const h = harness();

        await h.useCase.execute(dto);
        const second = await h.useCase.execute(dto);

        expect(second.status).toBe('already-done');
        expect(h.bitrix.deal.set).toHaveBeenCalledTimes(1);
        expect(h.rpaComments()).toBe(1);
        expect(h.productSets()).toBe(1);
        expect(h.orkDispatches()).toBe(1);
    });

    it('повтор после падения шага продолжает с него, сделку не создаёт', async () => {
        const h = harness();
        h.bitrix.timeline.addTimelineComment.mockRejectedValueOnce(
            new Error('Bitrix 503'),
        );

        await expect(h.useCase.execute(dto)).rejects.toThrow('Bitrix 503');
        expect(h.rpa[SERVICE_DEAL]).toBe(NEW_DEAL);
        expect(h.rpa[DONE]).toBeUndefined();
        expect(h.journal()?.steps['deal-comment']?.state).toBe('failed');

        const retry = await h.useCase.execute(dto);

        expect(retry).toEqual({ status: 'resumed', dealId: NEW_DEAL });
        expect(h.bitrix.deal.set).toHaveBeenCalledTimes(1);
        // комментарий в заявке прошёл в первый раз — не повторяется
        expect(h.rpaComments()).toBe(1);
        // упавший комментарий в сделке — повторён
        expect(h.bitrix.timeline.addTimelineComment).toHaveBeenCalledTimes(2);
        expect(h.productSets()).toBe(1);
        expect(h.orkDispatches()).toBe(1);
        expect(h.rpa[DONE]).toBeDefined();
    });

    it('товары не копируются в сделку, где строки уже есть', async () => {
        const journal: InitDealProgress = {
            ...emptyInitDealProgress(),
            dealId: NEW_DEAL,
            rpaLinked: true,
            flow: 'supply',
            steps: {
                files: { state: 'done', at: 'x' },
                'rpa-comment': { state: 'done', at: 'x' },
                'deal-comment': { state: 'done', at: 'x' },
                products: { state: 'started', at: 'x' },
            },
        };
        const h = harness({
            rpa: { [SERVICE_DEAL]: NEW_DEAL },
            journal,
            dealRows: [{ id: 1 }],
        });

        const result = await h.useCase.execute(dto);

        expect(result.status).toBe('resumed');
        expect(h.productSets()).toBe(0);
        expect(h.bitrix.productRow.list).toHaveBeenCalledTimes(1);
        expect(h.copyInnerDeal.copyFromBaseDeal).toHaveBeenCalledTimes(1);
    });

    it('сделка в заявке без журнала: шаги с проверкой доделаны, остальное — людям', async () => {
        const h = harness({ rpa: { [SERVICE_DEAL]: NEW_DEAL } });

        const result = await h.useCase.execute(dto);

        expect(result).toEqual({
            status: 'manual',
            dealId: NEW_DEAL,
            steps: [
                'files',
                'rpa-comment',
                'deal-comment',
                'snapshot',
                'participants',
                'ork-tasks',
            ],
            reason: expect.any(String) as string,
        });
        expect(h.bitrix.deal.set).not.toHaveBeenCalled();
        // товары проверены и скопированы в пустую сделку
        expect(h.productSets()).toBe(1);
        expect(h.rpaComments()).toBe(0);
        expect(h.orkDispatches()).toBe(0);
        expect(h.copyInnerDeal.copyFromBaseDeal).not.toHaveBeenCalled();
        expect(h.rpa[DONE]).toBeUndefined();
        expect(h.journal()?.manual?.steps).toContain('ork-tasks');
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('ручная проверка'),
            expect.objectContaining({ telegram: true, domain: DOMAIN }),
        );
    });

    it('в заявке пусто, журнал знает живую сделку — вторую не создаём', async () => {
        const h = harness({
            journal: {
                ...emptyInitDealProgress(),
                dealId: NEW_DEAL,
                rpaLinked: false,
                flow: 'supply',
            },
            aliveDeals: [NEW_DEAL],
        });

        const result = await h.useCase.execute(dto);

        expect(result).toEqual({ status: 'resumed', dealId: NEW_DEAL });
        expect(h.bitrix.deal.set).not.toHaveBeenCalled();
        expect(h.rpa[SERVICE_DEAL]).toBe(NEW_DEAL);
        expect(h.rpaComments()).toBe(1);
    });

    it('сделку из журнала удалили — заводим новую', async () => {
        const h = harness({
            journal: {
                ...emptyInitDealProgress(),
                dealId: 400,
                rpaLinked: true,
                flow: 'supply',
                doneAt: '2026-11-30T10:00:00.000Z',
            },
            aliveDeals: [],
        });

        const result = await h.useCase.execute(dto);

        expect(result).toEqual({ status: 'created', dealId: NEW_DEAL });
        expect(h.bitrix.deal.set).toHaveBeenCalledTimes(1);
    });

    it('создание без ответа: найдена одна сделка компании — берём её', async () => {
        const h = harness({
            journal: {
                ...emptyInitDealProgress(),
                flow: 'supply',
                dealCreateStartedAt: '2026-12-01T07:00:00.000Z',
            },
            createdDeals: [612],
        });

        const result = await h.useCase.execute(dto);

        expect(result).toEqual({ status: 'resumed', dealId: 612 });
        expect(h.bitrix.deal.set).not.toHaveBeenCalled();
        expect(h.rpa[SERVICE_DEAL]).toBe(612);
    });

    it('создание без ответа: сделок не нашлось — создаём', async () => {
        const h = harness({
            journal: {
                ...emptyInitDealProgress(),
                flow: 'supply',
                dealCreateStartedAt: '2026-12-01T07:00:00.000Z',
            },
            createdDeals: [],
        });

        const result = await h.useCase.execute(dto);

        expect(result).toEqual({ status: 'created', dealId: NEW_DEAL });
        expect(h.bitrix.deal.set).toHaveBeenCalledTimes(1);
    });

    it('робот не поставил «Отправлена в очередь» — ставит джоба', async () => {
        const h = harness({ rpa: { [QUEUED]: '' } });

        await h.useCase.execute(dto);

        expect(h.rpa[QUEUED]).toEqual(expect.stringMatching(STAMP));
    });

    it('document_id не разобрать — без запросов в Битрикс', async () => {
        const h = harness();

        const result = await h.useCase.execute({
            ...dto,
            document_id: ['rpa', 'Item', 'мусор'],
        });

        expect(result.status).toBe('invalid');
        expect(h.bitrix.rpaItem.get).not.toHaveBeenCalled();
    });
});
