import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { compileCabinetApp } from './cabinet-app.fixture';

/** Все адреса приложения (без глобального префикса `/api`). */
const EXPECTED_ROUTES: readonly string[] = [
    // Вход с сайта
    'POST cabinet/auth/login',
    'POST cabinet/auth/refresh',
    'POST cabinet/auth/logout',
    'POST cabinet/auth/forgot-password',
    'GET cabinet/auth/password-link/:token',
    'POST cabinet/auth/set-password',
    'POST cabinet/auth/change-password',
    'GET cabinet/auth/confirm-email/:token',
    'POST cabinet/auth/confirm-email',
    // Профиль и порталы
    'GET cabinet/me',
    'GET cabinet/portals',
    'GET cabinet/portals/:portalId',
    // Участники
    'GET cabinet/portals/:portalId/members',
    'POST cabinet/portals/:portalId/members',
    'POST cabinet/portals/:portalId/members/:membershipId/approve',
    'POST cabinet/portals/:portalId/members/:membershipId/make-owner',
    'DELETE cabinet/portals/:portalId/members/:membershipId',
    // Доступ из фрейма Битрикс24
    'GET cabinet/frame/access',
    'POST cabinet/frame/access-request',
    // Привязка Telegram
    'POST cabinet/portals/:portalId/telegram/link-code',
    'GET cabinet/portals/:portalId/telegram/bindings',
    'DELETE cabinet/portals/:portalId/telegram/bindings/:bindingId',
    // Подключение портала и его ключи
    'GET cabinet/portals/:portalId/bitrix-app',
    'PUT cabinet/portals/:portalId/bitrix-app/keys',
    'POST cabinet/portals/:portalId/bitrix-app/check',
    'GET cabinet/portals/:portalId/keys',
    'PUT cabinet/portals/:portalId/keys',
    // Материалы AI
    'GET ai-settings/portals',
    'GET ai-settings/portals/:portalId/kinds',
    'GET ai-settings/portals/:portalId/documents',
    'GET ai-settings/portals/:portalId/document',
    'POST ai-settings/portals/:portalId/document',
    'DELETE ai-settings/portals/:portalId/document',
    'GET ai-settings/portals/:portalId/call-types',
    // Служебные
    'GET health',
    'GET health/ready',
    'GET metrics',
];

type ControllerClass = abstract new (...args: never[]) => object;

const isControllerClass = (value: unknown): value is ControllerClass =>
    typeof value === 'function';

/** Пути декоратора: у маршрута и контроллера может быть и строка, и список. */
const pathsOf = (target: object): string[] => {
    const path = Reflect.getMetadata(PATH_METADATA, target) as
        | string
        | string[]
        | undefined;
    return path === undefined ? [] : [path].flat();
};

const joinPath = (...parts: string[]): string =>
    parts
        .flatMap(part => part.split('/'))
        .filter(Boolean)
        .join('/');

/** «МЕТОД путь» каждой ручки контроллера. */
const routesOf = (controller: ControllerClass): string[] => {
    const prototype = controller.prototype as Record<string, object>;
    return new MetadataScanner()
        .getAllMethodNames(prototype)
        .map(name => prototype[name])
        .flatMap(handler =>
            pathsOf(controller).flatMap(prefix =>
                pathsOf(handler).map(path => {
                    const method = Reflect.getMetadata(
                        METHOD_METADATA,
                        handler,
                    ) as RequestMethod;
                    return `${RequestMethod[method]} ${joinPath(prefix, path)}`;
                }),
            ),
        );
};

/**
 * Приложение отдаёт ровно эти адреса. Новый модуль, который принёс свой
 * контроллер, роняет тест: сервисы подключают модулем без контроллеров
 * (ai/rules/app-api-surface.md), а нужную ручку добавляют в список.
 */
describe('Поверхность API приложения cabinet', () => {
    it('только ручки кабинета, материалов AI и служебные', async () => {
        const app = await compileCabinetApp();
        const routes = [...app.get(ModulesContainer).values()]
            .flatMap(module => [...module.controllers.values()])
            .map((wrapper): unknown => wrapper.metatype)
            .filter(isControllerClass)
            .flatMap(routesOf);

        expect([...new Set(routes)].sort()).toEqual(
            [...EXPECTED_ROUTES].sort(),
        );
    });
});
