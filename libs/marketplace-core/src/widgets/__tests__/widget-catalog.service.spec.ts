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
    parsePlacementComponentCode,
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
    });

    it('все места по умолчанию есть в справочнике', () => {
        const known = KNOWN_WIDGET_PLACES.map(place => place.code);
        for (const item of DEFAULT_WIDGET_CATALOG) {
            expect(known).toEqual(expect.arrayContaining([...item.places]));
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
        expect(widgetPlaceName('CRM_DYNAMIC_183_DETAIL_TAB')).toBe(
            'CRM_DYNAMIC_183_DETAIL_TAB',
        );
        expect(placementComponentCode('LEFT_MENU', 'report-sales')).toBe(
            'LEFT_MENU:report-sales',
        );
    });

    it('код компонента разбирается обратно; код другого вида — null', () => {
        expect(parsePlacementComponentCode('LEFT_MENU:report-sales')).toEqual({
            place: 'LEFT_MENU',
            widgetCode: 'report-sales',
        });
        for (const code of ['', 'LEFT_MENU', ':report-sales', 'a:b:c']) {
            expect(parsePlacementComponentCode(code)).toBeNull();
        }
    });
});

describe('WidgetCatalogService (умолчание ← настройки вендора)', () => {
    let warn: jest.SpyInstance;

    const widgetOf = async (service: WidgetCatalogService, code: string) =>
        (await service.catalog()).find(item => item.code === code);

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => warn.mockRestore());

    it('без настроек — каталог по умолчанию', async () => {
        expect(await catalogWith({}).catalog()).toEqual(DEFAULT_WIDGET_CATALOG);
        expect(warn).not.toHaveBeenCalled();
    });

    it('название, места и адрес из настроек перекрывают умолчание', async () => {
        const service = catalogWith({
            MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR: ' КП Гарант ',
            MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR:
                'CRM_LEAD_DETAIL_TAB, TASK_VIEW_TAB',
            MARKETPLACE_WIDGET_URL_KONSTRUCTOR: 'https://kp.april-app.ru/',
        });
        const widget = await widgetOf(service, 'konstructor');

        expect(widget).toMatchObject({
            code: 'konstructor',
            product: 'sales',
            title: 'КП Гарант',
            places: ['CRM_LEAD_DETAIL_TAB', 'TASK_VIEW_TAB'],
            frontUrl: 'https://kp.april-app.ru/',
        });
    });

    it('неверные значения игнорируются с предупреждением — действует умолчание', async () => {
        const service = catalogWith({
            MARKETPLACE_WIDGET_TITLE_EVENT_SALES: 'я'.repeat(101),
            MARKETPLACE_WIDGET_PLACES_EVENT_SALES: 'LEFT_MENU, LEFT_MENU',
            MARKETPLACE_WIDGET_URL_EVENT_SALES: 'next.april-app.ru/sales',
        });
        const widget = await widgetOf(service, 'event-sales');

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

        expect((await widgetOf(fromEnv, 'report-sales'))?.places).toEqual([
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

    describe('свежие настройки для «Обновить виджеты»', () => {
        const KEY = 'MARKETPLACE_WIDGET_PLACES_REPORT_SALES';

        /** Читатель с кэшем: новое значение видно только после refresh. */
        const cachedReader = () => {
            let cached = 'LEFT_MENU';
            const refresh = jest.fn(() => {
                cached = 'TASK_VIEW_TAB';
            });
            return {
                ...envOnlyReader(key => (key === KEY ? cached : undefined)),
                refresh,
            };
        };

        it('fresh — сбрасывает кэш до чтения', async () => {
            const reader = cachedReader();
            const bindings = await new WidgetCatalogService(
                config,
                reader,
            ).desiredBindingsForWidgets(['report-sales'], { fresh: true });

            expect(reader.refresh).toHaveBeenCalledTimes(1);
            expect(bindings.map(item => item.place)).toEqual(['TASK_VIEW_TAB']);
        });

        it('без fresh и при чтении каталога кэш не трогается', async () => {
            const reader = cachedReader();
            const service = new WidgetCatalogService(config, reader);

            await service.desiredBindingsForWidgets(['report-sales']);
            await service.catalog();
            await service.states();

            expect(reader.refresh).not.toHaveBeenCalled();
        });

        it('читатель без refresh не падает', async () => {
            const bindings = await catalogWith({
                [KEY]: 'TASK_VIEW_TAB',
            }).desiredBindingsForWidgets(['report-sales'], { fresh: true });

            expect(bindings.map(item => item.place)).toEqual(['TASK_VIEW_TAB']);
        });
    });

    describe('состояние для страницы админки', () => {
        const URL_KEY = 'MARKETPLACE_WIDGET_URL_KONSTRUCTOR';
        const TITLE_KEY = 'MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR';

        const stateOf = async (
            env: Record<string, string>,
            values: Record<string, string>,
        ) => {
            const service = new WidgetCatalogService(
                {
                    get: jest.fn((key: string) => env[key]),
                } as unknown as ConfigService,
                envOnlyReader(key => values[key] ?? env[key]),
            );
            const states = await service.states();
            return states.find(state => state.widget.code === 'konstructor');
        };

        it('настройка поверх окружения: действует она, без неё — окружение', async () => {
            const state = await stateOf(
                { [URL_KEY]: 'https://env.test/kp' },
                { [URL_KEY]: 'https://admin.test/kp' },
            );

            expect(state).toMatchObject({
                widget: { frontUrl: 'https://admin.test/kp' },
                fallback: { frontUrl: 'https://env.test/kp' },
                configured: { title: false, places: false, frontUrl: true },
            });
        });

        it('негодное значение не считается настроенным — действует умолчание из кода', async () => {
            const state = await stateOf(
                { [URL_KEY]: 'env.test/kp' },
                { [TITLE_KEY]: 'я'.repeat(101) },
            );

            const code = findDefaultWidget('konstructor');
            expect(state).toEqual({
                widget: code,
                fallback: code,
                configured: { title: false, places: false, frontUrl: false },
            });
        });
    });
});
