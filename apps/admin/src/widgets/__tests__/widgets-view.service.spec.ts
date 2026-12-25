import { Logger, NotFoundException } from '@nestjs/common';
import {
    DEFAULT_WIDGET_CATALOG,
    findDefaultWidget,
} from '@lib/marketplace-core';
import { widgetsWorld } from './widgets.fixture';

const PLACES_KEY = 'MARKETPLACE_WIDGET_PLACES_REPORT_SALES';
const TITLE_KEY = 'MARKETPLACE_WIDGET_TITLE_REPORT_SALES';
const URL_KEY = 'MARKETPLACE_WIDGET_URL_REPORT_SALES';

describe('WidgetsViewService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('без настроек — каталог из кода: порядок, части, описания, источник default', async () => {
        const { widgets } = await widgetsWorld().views.catalog();

        expect(widgets.map(widget => widget.code)).toEqual(
            DEFAULT_WIDGET_CATALOG.map(item => item.code),
        );
        const report = findDefaultWidget('report-sales');
        expect(widgets.find(item => item.code === 'report-sales')).toEqual({
            code: 'report-sales',
            product: 'sales',
            description: report?.description,
            title: {
                value: report?.title,
                defaultValue: report?.title,
                source: 'default',
            },
            frontUrl: {
                value: report?.frontUrl,
                defaultValue: report?.frontUrl,
                source: 'default',
            },
            places: {
                value: ['LEFT_MENU'],
                defaultValue: ['LEFT_MENU'],
                source: 'default',
            },
            recommendedPlaces: [
                'LEFT_MENU',
                'CRM_DEAL_DETAIL_TAB',
                'CRM_COMPANY_DETAIL_TAB',
                'CRM_DEAL_DETAIL_ACTIVITY',
                'CRM_COMPANY_DETAIL_ACTIVITY',
                'CRM_LEAD_DETAIL_ACTIVITY',
                'TASK_VIEW_TAB',
            ],
            updatedAt: null,
            updatedBy: null,
        });
    });

    it('источники: админка важнее окружения, без админки — окружение', async () => {
        const { views, settings } = widgetsWorld({
            [TITLE_KEY]: 'Отчёт из env',
            [URL_KEY]: 'https://env.test/report',
        });
        await settings.save(TITLE_KEY, 'Отчёт', 'vadim');

        expect(await views.one('report-sales')).toMatchObject({
            title: {
                value: 'Отчёт',
                defaultValue: 'Отчёт из env',
                source: 'admin',
            },
            frontUrl: {
                value: 'https://env.test/report',
                defaultValue: 'https://env.test/report',
                source: 'env',
            },
            places: { source: 'default' },
        });
    });

    it('значение не прошло проверку — источник default и умолчание из кода', async () => {
        const { views, repository } = widgetsWorld({
            [URL_KEY]: 'env.test/report',
        });
        // Мимо проверки сохранения: так лежало бы значение, записанное давно.
        await repository.upsert({
            key: PLACES_KEY,
            value: 'LEFT_MENU, LEFT_MENU',
            isSecret: false,
            updatedBy: 'vadim',
        });

        const code = findDefaultWidget('report-sales');
        expect(await views.one('report-sales')).toMatchObject({
            places: {
                value: ['LEFT_MENU'],
                defaultValue: ['LEFT_MENU'],
                source: 'default',
            },
            frontUrl: {
                value: code?.frontUrl,
                defaultValue: code?.frontUrl,
                source: 'default',
            },
        });
    });

    it('рекомендуемые: места по умолчанию и места, стоящие у любого виджета, без повторов', async () => {
        const { views, settings } = widgetsWorld();
        await settings.save(
            'MARKETPLACE_WIDGET_PLACES_KONSTRUCTOR',
            'CRM_DYNAMIC_183_DETAIL_TAB, LEFT_MENU',
            null,
        );

        const { recommendedPlaces } = await views.one('konstructor');

        // Умолчание виджета — первым, хотя сейчас он стоит в других местах.
        expect(recommendedPlaces.slice(0, 4)).toEqual(
            findDefaultWidget('konstructor')?.places,
        );
        expect(recommendedPlaces).toContain('CRM_DYNAMIC_183_DETAIL_TAB');
        expect(new Set(recommendedPlaces).size).toBe(recommendedPlaces.length);
        expect((await views.one('report-service')).recommendedPlaces).toContain(
            'CRM_DYNAMIC_183_DETAIL_TAB',
        );
    });

    it('кто и когда менял — по последней правке среди полей', async () => {
        const { views, settings, repository } = widgetsWorld();
        repository.now = new Date('2026-12-25T12:00:00Z');
        await settings.save(TITLE_KEY, 'Отчёт', 'anna');
        repository.now = new Date('2026-12-20T12:00:00Z');
        await settings.save(PLACES_KEY, 'TASK_VIEW_TAB', 'vadim');

        expect(await views.one('report-sales')).toMatchObject({
            updatedAt: new Date('2026-12-25T12:00:00Z'),
            updatedBy: 'anna',
        });
    });

    it('неизвестный код — 404', async () => {
        await expect(
            widgetsWorld().views.one('no-such-widget'),
        ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('справочник: нет права — ровно у групп и контакт-центра', async () => {
        const { places, placeSections } = await widgetsWorld().views.catalog();

        expect(
            places
                .filter(place => place.missingScope !== null)
                .map(place => [place.code, place.missingScope]),
        ).toEqual([
            ['SONET_GROUP_DETAIL_TAB', 'sonet_group'],
            ['SONET_GROUP_TOOLBAR', 'sonet_group'],
            ['SONET_GROUP_ROBOT_DESIGNER_TOOLBAR', 'sonet_group'],
            ['CONTACT_CENTER', 'contact_center'],
        ]);
        expect(places.find(place => place.code === 'LEFT_MENU')).toEqual({
            code: 'LEFT_MENU',
            name: 'Пункт в левом меню',
            section: 'other',
            missingScope: null,
        });
        const sections = placeSections.map(section => section.code);
        for (const place of places) expect(sections).toContain(place.section);
    });
});
