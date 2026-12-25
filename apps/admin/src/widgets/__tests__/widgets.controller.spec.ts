import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Role } from '@lib/auth';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import { AdminWidgetDto, WidgetCatalogAdminDto } from '../dto/widgets.dto';
import { WidgetsController } from '../widgets.controller';
import { widgetsWorld } from './widgets.fixture';

const handlerOf = (name: 'catalog' | 'update'): object =>
    (WidgetsController.prototype as unknown as Record<string, object>)[name];

describe('WidgetsController', () => {
    it('admin/widgets: GET списка и PUT :code, только суперпользователь', () => {
        expect(Reflect.getMetadata(PATH_METADATA, WidgetsController)).toBe(
            'admin/widgets',
        );
        expect(Reflect.getMetadata(ROLES_KEY, WidgetsController)).toEqual([
            Role.SUPER_USER,
        ]);
        const catalog = handlerOf('catalog');
        const update = handlerOf('update');
        expect(Reflect.getMetadata(METHOD_METADATA, catalog)).toBe(
            RequestMethod.GET,
        );
        expect(Reflect.getMetadata(METHOD_METADATA, update)).toBe(
            RequestMethod.PUT,
        );
        expect(Reflect.getMetadata(PATH_METADATA, update)).toBe(':code');
        // Своих ролей у ручек нет — действуют роли контроллера.
        expect(Reflect.getMetadata(ROLES_KEY, catalog)).toBeUndefined();
        expect(Reflect.getMetadata(ROLES_KEY, update)).toBeUndefined();
    });

    it('GET: шесть виджетов, разделы и места', async () => {
        const { views, saver } = widgetsWorld();
        const dto = await new WidgetsController(views, saver).catalog();

        expect(dto).toBeInstanceOf(WidgetCatalogAdminDto);
        expect(dto.widgets).toHaveLength(6);
        expect(dto.placeSections[0]).toEqual({
            code: 'crm-card',
            title: 'Карточки CRM',
        });
        expect(dto.places[0]).toEqual({
            code: 'CRM_LEAD_DETAIL_TAB',
            name: 'Вкладка в карточке лида',
            section: 'crm-card',
            missingScope: null,
        });
    });

    it('PUT: пишет логин администратора, время правки — строкой ISO', async () => {
        const { views, saver } = widgetsWorld();
        const controller = new WidgetsController(views, saver);

        const dto = await controller.update(
            'report-sales',
            { title: 'Отчёт' },
            'vadim',
        );

        expect(dto).toBeInstanceOf(AdminWidgetDto);
        expect(dto).toMatchObject({
            code: 'report-sales',
            title: { value: 'Отчёт', source: 'admin' },
            updatedAt: '2026-10-29T15:00:00.000Z',
            updatedBy: 'vadim',
        });
    });

    it('PUT без логина в токене — автор неизвестен', async () => {
        const { views, saver } = widgetsWorld();

        const dto = await new WidgetsController(views, saver).update(
            'report-sales',
            { title: 'Отчёт' },
        );

        expect(dto.updatedBy).toBeNull();
    });
});
