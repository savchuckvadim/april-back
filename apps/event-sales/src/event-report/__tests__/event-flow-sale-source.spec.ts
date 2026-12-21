import { Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { GLOBAL_VALIDATION_PIPE_OPTIONS } from '@lib/core/bootstrap/global-validation-pipe';
import { EventFlowGuardService } from '../services/flow-guard/event-flow-guard.service';
import { checkSaleSource } from '../services/flow-guard/event-flow-sale-source.check';
import { reportSaleSources } from '../services/sale-source/sale-source';
import { parseEventTags } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';

/**
 * Источники продажи в гарде POST /flow (21.12.2026): сервер отчёт НЕ
 * отвергает (как с суммой, решение 15.09) — только след в журнале.
 * Источников может быть несколько; обязателен — хотя бы один, кроме
 * постпродажи и ТМЦ. Источников в каталоге нет — проверять нечего.
 */
const CATALOG = JSON.stringify([
    { code: 'vip', title: 'VIP' },
    { code: 'law_forum', title: 'Юрфорум', types: ['presentation', 'sale'] },
    { code: 'sale_src_xo', title: 'ХО', types: ['sale'] },
]);

const OK = { missing: false, dropped: [], malformed: false };

describe('checkSaleSource', () => {
    const required = { eventTags: CATALOG, requireSaleSource: true };
    const base = { isPostSale: false, isTmcMode: false, settings: required };

    it('обязателен и не выбран ни один — missing', () => {
        expect(checkSaleSource({ ...base, sources: [] })).toEqual({
            ...OK,
            missing: true,
        });
    });

    it('несколько источников — без замечаний', () => {
        expect(
            checkSaleSource({ ...base, sources: ['sale_src_xo', 'law_forum'] }),
        ).toEqual(OK);
    });

    it('не обязателен и не выбран — без замечаний', () => {
        expect(
            checkSaleSource({
                ...base,
                sources: undefined,
                settings: { eventTags: CATALOG },
            }),
        ).toEqual(OK);
    });

    it('коды не из источников каталога — в отброшенные; одни они — источника нет', () => {
        expect(
            checkSaleSource({ ...base, sources: ['vip', 'unknown'] }),
        ).toEqual({ ...OK, missing: true, dropped: ['vip', 'unknown'] });
    });

    it('постпродажа и ТМЦ — не требуется', () => {
        expect(
            checkSaleSource({ ...base, sources: [], isPostSale: true }),
        ).toEqual(OK);
        expect(
            checkSaleSource({ ...base, sources: [], isTmcMode: true }),
        ).toEqual(OK);
    });

    it('источников в каталоге нет — не требуется даже при включённой настройке', () => {
        expect(
            checkSaleSource({
                ...base,
                sources: [],
                settings: {
                    eventTags: JSON.stringify([{ code: 'vip', title: 'VIP' }]),
                    requireSaleSource: true,
                },
            }),
        ).toEqual(OK);
    });

    it('пришло не списком строк — malformed, без исключения', () => {
        for (const sources of [5, 'sale_src_xo', { a: 1 }, [1, 'x']]) {
            expect(checkSaleSource({ ...base, sources }).malformed).toBe(true);
        }
    });
});

describe('EventFlowGuardService: источники продажи', () => {
    const dto = (
        sale: Record<string, unknown>,
        over: Record<string, unknown> = {},
    ): EventSalesFlowDto =>
        ({
            domain: 'x.bitrix24.ru',
            report: {
                workStatus: { current: { code: 'success' } },
                tags: ['law_forum'],
            },
            context: { companyId: 431, dealId: 50 },
            sale,
            ...over,
        }) as unknown as EventSalesFlowDto;

    const makeGuard = () =>
        new EventFlowGuardService({
            resolve: () =>
                Promise.resolve({
                    eventTags: CATALOG,
                    requireSaleSource: true,
                }),
        } as unknown as PortalAppSettingsService);

    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    it('продажа без обязательного источника — проходит, но с предупреждением (признак в report.tags источником не считается)', async () => {
        await expect(
            makeGuard().assertValid(dto({ sources: [] })),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('без источника продажи'),
        );
    });

    it('несколько источников — без предупреждений', async () => {
        await makeGuard().assertValid(
            dto({ sources: ['sale_src_xo', 'law_forum'] }),
        );
        expect(warn).not.toHaveBeenCalled();
    });

    it('чужие коды в источниках — предупреждение, отчёт проходит', async () => {
        await expect(
            makeGuard().assertValid(
                dto({ sources: ['sale_src_xo', 'unknown'] }),
            ),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('[unknown]'));
    });

    it('постпродажа и ТМЦ без источника — без предупреждения', async () => {
        await makeGuard().assertValid(
            dto({ sources: [] }, { isPostSale: true }),
        );
        await makeGuard().assertValid(
            dto({ sources: [] }, { departament: { mode: { code: 'tmc' } } }),
        );
        expect(warn).not.toHaveBeenCalled();
    });
});

/**
 * По правилам глобального пайпа (whitelist, неявное приведение): у `sale` нет
 * @ValidateNested, поэтому кривые `sale.sources` доходят как есть — сервер
 * не падает, ничего не пишет и оставляет одно предупреждение.
 */
describe('кривые sale.sources на входе POST /flow', () => {
    const catalog = parseEventTags(CATALOG);

    const throughPipeRules = async (
        sources: unknown,
    ): Promise<EventSalesFlowDto> => {
        const dto = plainToInstance(
            EventSalesFlowDto,
            {
                domain: 'x.bitrix24.ru',
                report: { workStatus: { current: { code: 'success' } } },
                context: { companyId: 431 },
                sale: { sources },
            },
            GLOBAL_VALIDATION_PIPE_OPTIONS.transformOptions,
        );
        const errors = await validate(dto, {
            whitelist: true,
            skipMissingProperties: true,
        });
        expect(errors.some(error => error.property === 'sale')).toBe(false);
        return dto;
    };

    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    // Объект пайп (неявное приведение к Array) превращает в пустой список —
    // остаётся «нет обязательного источника»; число и строка доходят как
    // есть — «не списком строк».
    it.each([
        [5, 'не списком строк'],
        ['sale_src_xo', 'не списком строк'],
        [{ code: 'sale_src_xo' }, 'без источника продажи'],
    ])(
        'sources = %p — без исключения, ничего не пишется, одно предупреждение',
        async (sources, warning) => {
            const dto = await throughPipeRules(sources);
            const guard = new EventFlowGuardService({
                resolve: () =>
                    Promise.resolve({
                        eventTags: CATALOG,
                        requireSaleSource: true,
                    }),
            } as unknown as PortalAppSettingsService);

            await expect(guard.assertValid(dto)).resolves.toBeUndefined();
            expect(
                reportSaleSources({
                    isSuccessSale: true,
                    dto,
                    kpiSigns: { tagCatalog: catalog },
                }),
            ).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(expect.stringContaining(warning));
        },
    );
});
