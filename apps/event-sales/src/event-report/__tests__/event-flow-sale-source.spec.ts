import { Logger } from '@nestjs/common';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { EventFlowGuardService } from '../services/flow-guard/event-flow-guard.service';
import {
    checkSaleSource,
    SALE_SOURCE_ISSUE,
} from '../services/flow-guard/event-flow-sale-source.check';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';

/**
 * Источник продажи в гарде POST /flow (21.12.2026): сервер отчёт НЕ
 * отвергает (как с суммой, решение 15.09) — только след в журнале. Нет
 * источников в каталоге или постпродажа — проверять нечего.
 */
const CATALOG = JSON.stringify([
    { code: 'vip', title: 'VIP' },
    { code: 'sale_src_xo', title: 'ХО', group: 'sale_source' },
    { code: 'sale_src_site', title: 'Сайт', group: 'sale_source' },
]);

describe('checkSaleSource', () => {
    const required = { eventTags: CATALOG, requireSaleSource: true };

    it('обязателен и не выбран — missing', () => {
        expect(
            checkSaleSource({
                tags: ['vip'],
                isPostSale: false,
                settings: required,
            }),
        ).toBe(SALE_SOURCE_ISSUE.missing);
    });

    it('не обязателен и не выбран — без замечаний', () => {
        expect(
            checkSaleSource({
                tags: undefined,
                isPostSale: false,
                settings: { eventTags: CATALOG },
            }),
        ).toBeNull();
    });

    it('выбрано два — multiple (и при необязательном)', () => {
        expect(
            checkSaleSource({
                tags: ['sale_src_site', 'sale_src_xo'],
                isPostSale: false,
                settings: { eventTags: CATALOG },
            }),
        ).toBe(SALE_SOURCE_ISSUE.multiple);
    });

    it('выбран один — без замечаний', () => {
        expect(
            checkSaleSource({
                tags: ['sale_src_xo'],
                isPostSale: false,
                settings: required,
            }),
        ).toBeNull();
    });

    it('постпродажа — не требуется', () => {
        expect(
            checkSaleSource({ tags: [], isPostSale: true, settings: required }),
        ).toBeNull();
    });

    it('источников в каталоге нет — не требуется даже при включённой настройке', () => {
        expect(
            checkSaleSource({
                tags: [],
                isPostSale: false,
                settings: {
                    eventTags: JSON.stringify([{ code: 'vip', title: 'VIP' }]),
                    requireSaleSource: true,
                },
            }),
        ).toBeNull();
    });
});

describe('EventFlowGuardService: источник продажи', () => {
    const dto = (tags: string[], isPostSale = false): EventSalesFlowDto =>
        ({
            domain: 'x.bitrix24.ru',
            isPostSale,
            report: {
                workStatus: { current: { code: 'success' } },
                tags,
            },
            context: { companyId: 431, dealId: 50 },
            sale: {},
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

    it('продажа без обязательного источника — проходит, но с предупреждением', async () => {
        await expect(makeGuard().assertValid(dto([]))).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('без источника продажи'),
        );
    });

    it('два источника — проходит, предупреждение про первый по каталогу', async () => {
        await expect(
            makeGuard().assertValid(dto(['sale_src_site', 'sale_src_xo'])),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('записан первый по каталогу'),
        );
    });

    it('постпродажа без источника — без предупреждения', async () => {
        await makeGuard().assertValid(dto([], true));
        expect(warn).not.toHaveBeenCalled();
    });
});
