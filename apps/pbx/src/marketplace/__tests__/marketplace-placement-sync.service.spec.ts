import { ConfigService } from '@nestjs/config';
import { MarketplacePlacementSyncService } from '../services/marketplace-placement-sync.service';
import { MarketplacePlacementReader } from '../services/marketplace-placement.reader';
import { MarketplaceBxClient } from '../clients/marketplace-bx.client';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { getDesiredBindingsForWidgets } from '../config/marketplace-manifest';
import { WidgetCatalogService } from '@lib/marketplace-core';
import { envOnlyReader } from '@lib/vendor-settings';

type BxMock = jest.Mocked<
    Pick<
        MarketplaceBxClient,
        'listPlacements' | 'bindPlacement' | 'unbindPlacement'
    >
>;
type RepoMock = jest.Mocked<
    Pick<MarketplaceInstallRepository, 'upsertComponents'>
>;

const API = 'https://api.pbx.april-app.ru';
/** Виджеты отдела продаж — список из настройки портала app_widgets */
const SALES_WIDGETS = ['event-sales', 'konstructor', 'report-sales'];
const DESIRED = getDesiredBindingsForWidgets(SALES_WIDGETS);
/** Места event-sales по умолчанию (каталог в коде). */
const EVENT_SALES_PLACES = DESIRED.filter(
    item => item.widget.code === 'event-sales',
).length;

describe('MarketplacePlacementSyncService (diff каталог ↔ портал)', () => {
    let service: MarketplacePlacementSyncService;
    let bx: BxMock;
    let repo: RepoMock;
    /** Настройки вендора «из админки» для каталога виджетов. */
    let settings: Record<string, string>;

    beforeEach(() => {
        settings = {};
        bx = {
            listPlacements: jest
                .fn()
                .mockResolvedValue({ ok: true, result: [] }),
            bindPlacement: jest.fn().mockResolvedValue({ ok: true }),
            unbindPlacement: jest.fn().mockResolvedValue({ ok: true }),
        };
        repo = {
            upsertComponents: jest.fn().mockResolvedValue(undefined),
        };
        const configService = {
            get: jest.fn().mockReturnValue(undefined),
        } as unknown as ConfigService;

        service = new MarketplacePlacementSyncService(
            bx as unknown as MarketplaceBxClient,
            repo as unknown as MarketplaceInstallRepository,
            new MarketplacePlacementReader(
                bx as unknown as MarketplaceBxClient,
                configService,
            ),
            new WidgetCatalogService(
                configService,
                envOnlyReader(key => settings[key]),
            ),
        );
    });

    it('пустой портал: биндит все целевые пары «виджет × место»', async () => {
        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            SALES_WIDGETS,
        );

        expect(result.bound).toBe(DESIRED.length);
        expect(result.unbound).toBe(0);
        expect(result.errors).toBe(0);
        expect(bx.bindPlacement).toHaveBeenCalledTimes(DESIRED.length);
        // event-sales биндится в ОБА своих места одной и той же HANDLER-URL
        expect(bx.bindPlacement).toHaveBeenCalledWith(
            'portal.bitrix24.ru',
            'at',
            'CRM_DEAL_DETAIL_TAB',
            `${API}/api/bitrix-marketplace/placement/event-sales`,
            'ОП Звонки',
            expect.any(String),
        );
        expect(bx.bindPlacement).toHaveBeenCalledWith(
            'portal.bitrix24.ru',
            'at',
            'CRM_COMPANY_DETAIL_TAB',
            `${API}/api/bitrix-marketplace/placement/event-sales`,
            'ОП Звонки',
            expect.any(String),
        );
    });

    it('всё уже привязано: идемпотентность — bind не вызывается', async () => {
        bx.listPlacements.mockResolvedValue({
            ok: true,
            result: DESIRED.map(item => ({
                placement: item.place,
                handler: `${API}/api/bitrix-marketplace/placement/${item.widget.code}`,
            })),
        });

        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            SALES_WIDGETS,
        );

        expect(result.bound).toBe(0);
        expect(result.unbound).toBe(0);
        expect(bx.bindPlacement).not.toHaveBeenCalled();
        expect(bx.unbindPlacement).not.toHaveBeenCalled();
    });

    it('лишняя НАША привязка (виджет убран из эталона) → unbind + компонент skipped/unbound', async () => {
        bx.listPlacements.mockResolvedValue({
            ok: true,
            result: [
                {
                    placement: 'CRM_LEAD_DETAIL_TAB',
                    handler: `${API}/api/bitrix-marketplace/placement/old-widget`,
                },
            ],
        });

        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            SALES_WIDGETS,
        );

        expect(result.unbound).toBe(1);
        expect(bx.unbindPlacement).toHaveBeenCalledWith(
            'portal.bitrix24.ru',
            'at',
            'CRM_LEAD_DETAIL_TAB',
            `${API}/api/bitrix-marketplace/placement/old-widget`,
        );
        expect(repo.upsertComponents).toHaveBeenCalledWith(
            'install-uuid',
            BigInt(1),
            expect.arrayContaining([
                expect.objectContaining({
                    status: 'skipped',
                    reasonCode: 'unbound',
                }),
            ]),
        );
    });

    it('чужой handler не трогается (unbind только наших привязок)', async () => {
        bx.listPlacements.mockResolvedValue({
            ok: true,
            result: [
                {
                    placement: 'CRM_DEAL_DETAIL_TAB',
                    handler: 'https://other-app.example.com/handler',
                },
            ],
        });

        await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            SALES_WIDGETS,
        );

        expect(bx.unbindPlacement).not.toHaveBeenCalled();
    });

    it('ошибка bind → компонент error + исключение (установка узнает о провале)', async () => {
        bx.bindPlacement.mockResolvedValue({
            ok: false,
            error: 'ERROR',
            errorDescription: 'boom',
        });

        await expect(
            service.syncPlacements(
                'portal.bitrix24.ru',
                'at',
                'install-uuid',
                BigInt(1),
                SALES_WIDGETS,
            ),
        ).rejects.toThrow('placement.bind failed');

        expect(repo.upsertComponents).toHaveBeenCalledWith(
            'install-uuid',
            BigInt(1),
            expect.arrayContaining([
                expect.objectContaining({
                    status: 'error',
                    reasonCode: 'bitrix_error',
                }),
            ]),
        );
    });

    it('placement.get недоступен → считаем портал пустым и биндим всё', async () => {
        bx.listPlacements.mockResolvedValue({
            ok: false,
            error: 'expired_token',
        });

        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            SALES_WIDGETS,
        );

        expect(result.bound).toBe(DESIRED.length);
    });

    /*
     * Список виджетов портала пуст (действующие порталы: виджеты стоят
     * старыми привязками) — синхронизация не делает НИЧЕГО: ни bind, ни
     * unbind, ни даже placement.get.
     */
    it('пустой список виджетов → полный no-op', async () => {
        bx.listPlacements.mockResolvedValue({
            ok: true,
            result: [
                {
                    placement: 'CRM_DEAL_DETAIL_TAB',
                    handler: `${API}/api/bitrix-marketplace/placement/konstructor`,
                },
            ],
        });

        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            [],
        );

        expect(result).toEqual({ bound: 0, unbound: 0, errors: 0, total: 0 });
        expect(bx.listPlacements).not.toHaveBeenCalled();
        expect(bx.bindPlacement).not.toHaveBeenCalled();
        expect(bx.unbindPlacement).not.toHaveBeenCalled();
    });

    it('часть виджетов: ставятся только выбранные, наши лишние снимаются', async () => {
        bx.listPlacements.mockResolvedValue({
            ok: true,
            result: [
                {
                    placement: 'CRM_DEAL_DETAIL_TAB',
                    handler: `${API}/api/bitrix-marketplace/placement/konstructor`,
                },
            ],
        });

        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            ['event-sales'],
        );

        // event-sales: все его места по умолчанию → столько же bind
        expect(result.bound).toBe(EVENT_SALES_PLACES);
        expect(bx.bindPlacement).toHaveBeenCalledTimes(EVENT_SALES_PLACES);
        // konstructor не в списке → наша привязка снимается
        expect(result.unbound).toBe(1);
        expect(bx.unbindPlacement).toHaveBeenCalledWith(
            'portal.bitrix24.ru',
            'at',
            'CRM_DEAL_DETAIL_TAB',
            `${API}/api/bitrix-marketplace/placement/konstructor`,
        );
    });

    it('переустановка: все наши привязки снимаются и ставятся заново, чужие не трогаются', async () => {
        bx.listPlacements.mockResolvedValue({
            ok: true,
            result: [
                {
                    placement: 'CRM_DEAL_DETAIL_TAB',
                    handler: `${API}/api/bitrix-marketplace/placement/event-sales`,
                },
                {
                    placement: 'CRM_DEAL_DETAIL_TAB',
                    handler: 'https://other-app.example.com/handler',
                },
            ],
        });

        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            ['event-sales'],
            { force: true },
        );

        // наша привязка снята, чужая — нет
        expect(bx.unbindPlacement).toHaveBeenCalledTimes(1);
        expect(bx.unbindPlacement).toHaveBeenCalledWith(
            'portal.bitrix24.ru',
            'at',
            'CRM_DEAL_DETAIL_TAB',
            `${API}/api/bitrix-marketplace/placement/event-sales`,
        );
        // все пары event-sales поставлены заново, включая ту, что была
        expect(result.unbound).toBe(1);
        expect(result.bound).toBe(EVENT_SALES_PLACES);
        expect(bx.bindPlacement).toHaveBeenCalledTimes(EVENT_SALES_PLACES);
    });

    it('переустановка с пустым списком — тоже no-op (действующие порталы)', async () => {
        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            [],
            { force: true },
        );

        expect(result.total).toBe(0);
        expect(bx.unbindPlacement).not.toHaveBeenCalled();
    });

    it('неизвестный код в списке игнорируется', async () => {
        const result = await service.syncPlacements(
            'portal.bitrix24.ru',
            'at',
            'install-uuid',
            BigInt(1),
            ['no-such-widget', 'report-sales'],
        );

        expect(result.total).toBe(1);
        expect(bx.bindPlacement).toHaveBeenCalledTimes(1);
    });

    /*
     * Места и название из админки (15.12.2026): сменили места виджета —
     * «Обновить виджеты» ставит новую пару и снимает убранную.
     */
    describe('каталог из админки', () => {
        const reportHandler = `${API}/api/bitrix-marketplace/placement/report-sales`;

        it('места сменили секунду назад: синхронизация просит настройки из базы, а не из кэша', async () => {
            const bindings = jest.spyOn(
                WidgetCatalogService.prototype,
                'desiredBindingsForWidgets',
            );

            await service.syncPlacements(
                'portal.bitrix24.ru',
                'at',
                'install-uuid',
                BigInt(1),
                ['report-sales'],
            );

            expect(bindings).toHaveBeenCalledWith(['report-sales'], {
                fresh: true,
            });
            bindings.mockRestore();
        });

        it('места из настройки: новая пара привязывается, убранная снимается; название — из настройки', async () => {
            settings.MARKETPLACE_WIDGET_PLACES_REPORT_SALES =
                'CRM_DEAL_DETAIL_TAB';
            settings.MARKETPLACE_WIDGET_TITLE_REPORT_SALES = 'Отчёт продаж';
            bx.listPlacements.mockResolvedValue({
                ok: true,
                result: [{ placement: 'LEFT_MENU', handler: reportHandler }],
            });

            const result = await service.syncPlacements(
                'portal.bitrix24.ru',
                'at',
                'install-uuid',
                BigInt(1),
                ['report-sales'],
            );

            expect(result).toEqual({
                bound: 1,
                unbound: 1,
                errors: 0,
                total: 1,
            });
            expect(bx.bindPlacement).toHaveBeenCalledWith(
                'portal.bitrix24.ru',
                'at',
                'CRM_DEAL_DETAIL_TAB',
                reportHandler,
                'Отчёт продаж',
                expect.any(String),
            );
            expect(bx.unbindPlacement).toHaveBeenCalledWith(
                'portal.bitrix24.ru',
                'at',
                'LEFT_MENU',
                reportHandler,
            );
            expect(repo.upsertComponents).toHaveBeenCalledWith(
                'install-uuid',
                BigInt(1),
                [
                    expect.objectContaining({
                        componentCode: 'LEFT_MENU:report-sales',
                        status: 'skipped',
                        reasonCode: 'unbound',
                    }),
                ],
            );
        });

        it('повторный запуск с теми же настройками ничего не меняет', async () => {
            settings.MARKETPLACE_WIDGET_PLACES_REPORT_SALES =
                'CRM_DEAL_DETAIL_TAB';
            bx.listPlacements.mockResolvedValue({
                ok: true,
                result: [
                    {
                        placement: 'CRM_DEAL_DETAIL_TAB',
                        handler: reportHandler,
                    },
                ],
            });

            const result = await service.syncPlacements(
                'portal.bitrix24.ru',
                'at',
                'install-uuid',
                BigInt(1),
                ['report-sales'],
            );

            expect(result.bound + result.unbound).toBe(0);
            expect(bx.bindPlacement).not.toHaveBeenCalled();
            expect(bx.unbindPlacement).not.toHaveBeenCalled();
        });

        it('неверное значение в настройке игнорируется — места и название по умолчанию', async () => {
            settings.MARKETPLACE_WIDGET_PLACES_REPORT_SALES =
                'left_menu, LEFT_MENU';
            settings.MARKETPLACE_WIDGET_TITLE_REPORT_SALES = 'я'.repeat(101);

            const result = await service.syncPlacements(
                'portal.bitrix24.ru',
                'at',
                'install-uuid',
                BigInt(1),
                ['report-sales'],
            );

            expect(result.bound).toBe(1);
            expect(bx.bindPlacement).toHaveBeenCalledWith(
                'portal.bitrix24.ru',
                'at',
                'LEFT_MENU',
                reportHandler,
                'ОП KPI Отчёт',
                expect.any(String),
            );
        });
    });
});
