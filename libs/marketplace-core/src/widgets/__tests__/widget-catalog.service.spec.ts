import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { APP_WIDGET_CODES } from '@lib/portal-lib/store/app-settings/lib/app-widgets.registry';
import {
    envOnlyReader,
    parseWidgetPlaces,
    VendorSettingKey,
    vendorSettingOf,
    widgetPlacesSettingKey,
    widgetTitleSettingKey,
    widgetUrlSettingKey,
} from '@lib/vendor-settings';
import {
    DEFAULT_WIDGET_CATALOG,
    findDefaultWidget,
    placementComponentCode,
} from '../widget-catalog.defaults';
import { WidgetCatalogService } from '../widget-catalog.service';
import { KNOWN_WIDGET_PLACES, widgetPlaceName } from '../widget-places.const';

const config = { get: jest.fn() } as unknown as ConfigService;

/** Каталог с настройками «из админки». */
const catalogWith = (values: Record<string, string>): WidgetCatalogService =>
    new WidgetCatalogService(
        config,
        envOnlyReader(key => values[key]),
    );

describe('каталог виджетов по умолчанию', () => {
    it('в каталоге ровно виджеты реестра APP_WIDGETS, каждый по одному разу', () => {
        expect(DEFAULT_WIDGET_CATALOG.map(item => item.code).sort()).toEqual(
            [...APP_WIDGET_CODES].sort(),
        );
    });

    it('места по умолчанию проходят ту же проверку, что настройка в админке', () => {
        for (const item of DEFAULT_WIDGET_CATALOG) {
            expect(parseWidgetPlaces(item.places.join(','))).toEqual({
                ok: true,
                places: [...item.places],
            });
        }
        for (const place of KNOWN_WIDGET_PLACES) {
            expect(parseWidgetPlaces(place.code).ok).toBe(true);
        }
    });

    it('подсказки админки показывают те же умолчания, что в каталоге', () => {
        const example = (key: string): string =>
            vendorSettingOf(key as VendorSettingKey).example;
        for (const item of DEFAULT_WIDGET_CATALOG) {
            expect(example(widgetTitleSettingKey(item.code))).toBe(item.title);
            expect(example(widgetUrlSettingKey(item.code))).toBe(item.frontUrl);
            expect(example(widgetPlacesSettingKey(item.code))).toBe(
                item.places.join(', '),
            );
        }
    });

    it('умолчания владельца на 15.12.2026', () => {
        expect(findDefaultWidget('event-sales')).toMatchObject({
            title: 'ОП Звонки',
            frontUrl: 'https://next.april-app.ru/sales',
            places: [
                'CRM_DEAL_DETAIL_TAB',
                'CRM_COMPANY_DETAIL_TAB',
                'CRM_DEAL_DETAIL_ACTIVITY',
                'CRM_COMPANY_DETAIL_ACTIVITY',
                'CRM_LEAD_DETAIL_ACTIVITY',
                'TASK_VIEW_TAB',
            ],
        });
        expect(findDefaultWidget('report-service')).toMatchObject({
            title: 'Отчёт ОС',
            frontUrl: 'https://next.april-app.ru/kpi-service/report',
            places: ['LEFT_MENU'],
        });
        expect(findDefaultWidget('no-such-widget')).toBeUndefined();
    });

    it('русское название места; неизвестное место — сам код', () => {
        expect(widgetPlaceName('TASK_VIEW_TAB')).toBe(
            'Вкладка в форме просмотра задачи',
        );
        expect(widgetPlaceName('CRM_SMART_INVOICE_DETAIL_TAB')).toBe(
            'CRM_SMART_INVOICE_DETAIL_TAB',
        );
        expect(placementComponentCode('LEFT_MENU', 'report-sales')).toBe(
            'LEFT_MENU:report-sales',
        );
    });
});

describe('WidgetCatalogService (умолчание ← настройки вендора)', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => warn.mockRestore());

    it('без настроек — каталог по умолчанию', async () => {
        expect(await catalogWith({}).catalog()).toEqual(DEFAULT_WIDGET_CATALOG);
        expect(warn).not.toHaveBeenCalled();
    });

    it('название, места и адрес из настроек перекрывают умолчание', async () => {
        const widget = await catalogWith({
            MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR: ' КП Гарант ',
            MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR:
                'CRM_LEAD_DETAIL_TAB, TASK_VIEW_TAB',
            MARKETPLACE_WIDGET_URL_KONSTRUCTOR: 'https://kp.april-app.ru/',
        }).find('konstructor');

        expect(widget).toMatchObject({
            code: 'konstructor',
            product: 'sales',
            title: 'КП Гарант',
            places: ['CRM_LEAD_DETAIL_TAB', 'TASK_VIEW_TAB'],
            frontUrl: 'https://kp.april-app.ru/',
        });
    });

    it('неверные значения игнорируются с предупреждением — действует умолчание', async () => {
        const widget = await catalogWith({
            MARKETPLACE_WIDGET_TITLE_EVENT_SALES: 'я'.repeat(101),
            MARKETPLACE_WIDGET_PLACES_EVENT_SALES: 'LEFT_MENU, LEFT_MENU',
            MARKETPLACE_WIDGET_URL_EVENT_SALES: 'next.april-app.ru/sales',
        }).find('event-sales');

        expect(widget).toEqual(findDefaultWidget('event-sales'));
        expect(warn).toHaveBeenCalledTimes(3);
    });

    it('сбой чтения настроек — каталог по умолчанию и предупреждение', async () => {
        const service = new WidgetCatalogService(config, {
            get: jest.fn(),
            getMany: jest.fn().mockRejectedValue(new Error('db down')),
        });

        expect(await service.catalog()).toEqual(DEFAULT_WIDGET_CATALOG);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
    });

    it('без читателя настроек — env через ConfigService', async () => {
        const fromEnv = new WidgetCatalogService({
            get: jest.fn((key: string) =>
                key === 'MARKETPLACE_WIDGET_PLACES_REPORT_SALES'
                    ? 'LEFT_MENU,CRM_DEAL_DETAIL_TAB'
                    : undefined,
            ),
        } as unknown as ConfigService);

        expect((await fromEnv.find('report-sales'))?.places).toEqual([
            'LEFT_MENU',
            'CRM_DEAL_DETAIL_TAB',
        ]);
    });

    it('целевые пары — по действующим местам выбранных виджетов, чужие коды пропускаются', async () => {
        const bindings = await catalogWith({
            MARKETPLACE_WIDGET_PLACES_REPORT_SALES: 'LEFT_MENU, TASK_VIEW_TAB',
        }).desiredBindingsForWidgets(['report-sales', 'no-such-widget']);

        expect(
            bindings.map(item => `${item.place}:${item.widget.code}`),
        ).toEqual(['LEFT_MENU:report-sales', 'TASK_VIEW_TAB:report-sales']);
    });
});
