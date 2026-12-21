import { Logger } from '@nestjs/common';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { EventFlowGuardService } from '../services/flow-guard/event-flow-guard.service';
import { checkSaleSource } from '../services/flow-guard/event-flow-sale-source.check';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';

/**
 * Источники продажи в гарде POST /flow (21.12.2026): сервер отчёт НЕ
 * отвергает (как с суммой, решение 15.09) — только след в журнале.
 * Источников может быть несколько; обязателен — хотя бы один. Нет
 * источников в каталоге или постпродажа — проверять нечего.
 */
const CATALOG = JSON.stringify([
    { code: 'vip', title: 'VIP' },
    { code: 'law_forum', title: 'Юрфорум', types: ['presentation', 'sale'] },
    { code: 'sale_src_xo', title: 'ХО', types: ['sale'] },
]);

describe('checkSaleSource', () => {
    const required = { eventTags: CATALOG, requireSaleSource: true };

    it('обязателен и не выбран ни один — missing', () => {
        expect(
            checkSaleSource({
                sources: [],
                isPostSale: false,
                settings: required,
            }),
        ).toEqual({ missing: true, dropped: [] });
    });

    it('несколько источников — без замечаний', () => {
        expect(
            checkSaleSource({
                sources: ['sale_src_xo', 'law_forum'],
                isPostSale: false,
                settings: required,
            }),
        ).toEqual({ missing: false, dropped: [] });
    });

    it('не обязателен и не выбран — без замечаний', () => {
        expect(
            checkSaleSource({
                sources: undefined,
                isPostSale: false,
                settings: { eventTags: CATALOG },
            }),
        ).toEqual({ missing: false, dropped: [] });
    });

    it('коды не из источников каталога — в отброшенные; одни они — источника нет', () => {
        expect(
            checkSaleSource({
                sources: ['vip', 'unknown'],
                isPostSale: false,
                settings: required,
            }),
        ).toEqual({ missing: true, dropped: ['vip', 'unknown'] });
    });

    it('постпродажа — не требуется', () => {
        expect(
            checkSaleSource({
                sources: [],
                isPostSale: true,
                settings: required,
            }),
        ).toEqual({ missing: false, dropped: [] });
    });

    it('источников в каталоге нет — не требуется даже при включённой настройке', () => {
        expect(
            checkSaleSource({
                sources: [],
                isPostSale: false,
                settings: {
                    eventTags: JSON.stringify([{ code: 'vip', title: 'VIP' }]),
                    requireSaleSource: true,
                },
            }),
        ).toEqual({ missing: false, dropped: [] });
    });
});

describe('EventFlowGuardService: источники продажи', () => {
    const dto = (sources: string[], isPostSale = false): EventSalesFlowDto =>
        ({
            domain: 'x.bitrix24.ru',
            isPostSale,
            report: {
                workStatus: { current: { code: 'success' } },
                tags: ['law_forum'],
            },
            context: { companyId: 431, dealId: 50 },
            sale: { sources },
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
        await expect(makeGuard().assertValid(dto([]))).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('без источника продажи'),
        );
    });

    it('несколько источников — без предупреждений', async () => {
        await makeGuard().assertValid(dto(['sale_src_xo', 'law_forum']));
        expect(warn).not.toHaveBeenCalled();
    });

    it('чужие коды в источниках — предупреждение, отчёт проходит', async () => {
        await expect(
            makeGuard().assertValid(dto(['sale_src_xo', 'unknown'])),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('[unknown]'));
    });

    it('постпродажа без источника — без предупреждения', async () => {
        await makeGuard().assertValid(dto([], true));
        expect(warn).not.toHaveBeenCalled();
    });
});
