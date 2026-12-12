import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
    GUARDS_METADATA,
    INTERCEPTORS_METADATA,
    METHOD_METADATA,
    PATH_METADATA,
} from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import {
    PORTAL_SESSION_VIEW_AS_FORBIDDEN_DESCRIPTION,
    PortalSessionGuard,
} from '@lib/auth';
import {
    PORTAL_SESSION_ENFORCE_KEY,
    PORTAL_SESSION_VIEW_AS_KEY,
} from '@lib/auth/portal-session/portal-session.const';
import { DataImportController } from '../data-import.controller';
import { DataImportReviewController } from '../data-import-review.controller';
import { DataImportSessionController } from '../data-import-session.controller';
import { DataImportWriteController } from '../data-import-write.controller';
import { DATA_IMPORT_READ_FORBIDDEN_DESCRIPTION } from '../services/data-import-read-protected.decorator';
import { DataImportReadSessionInterceptor } from '../services/data-import-read-session.interceptor';
import { DataImportUploadSessionInterceptor } from '../services/data-import-upload-session.interceptor';
import { DATA_IMPORT_ROLLBACK_FORBIDDEN } from '../use-cases/data-import-rollback.use-case';

/**
 * Ручки «Загрузки данных» пишут в Битрикс клиента и отдают его данные,
 * поэтому сессия портала на них проверяется всегда — и там, где guard
 * работает в режиме «только лог». Списки ниже полные: новая ручка в любом
 * из контроллеров раздела роняет спеку, пока её явно не отнесут к одному из них.
 */

/** Пишущие с JSON-телом: домен и сотрудника тела сверяет сам guard. */
const WRITE_ROUTES = [
    'POST data-import/:importId/duplicates',
    'POST data-import/:importId/cancel',
    'POST data-import/:importId/start',
    'POST data-import/:importId/rollback',
];

/** Загрузка файла: тело multipart guard не видит — сверка после разбора. */
const UPLOAD_ROUTES = ['POST data-import/preview'];

/** Читающие данные клиента: guard query не читает — портал сверяется отдельно. */
const READ_ROUTES = [
    'GET data-import',
    'GET data-import/:importId',
    'GET data-import/:importId/preview',
    'GET data-import/:importId/preflight',
    'GET data-import/:importId/columns',
    'GET data-import/employees',
];

/** Единственное исключение без сессии: пустой шаблон, данных клиента в нём нет. */
const OPEN_ROUTES = ['GET data-import/template'];

type Ctor = abstract new (...args: never[]) => unknown;
type Handler = (...args: never[]) => unknown;

interface Route {
    /** «МЕТОД путь», как в Swagger. */
    route: string;
    handler: Handler;
    controller: Ctor;
}

/** Пометки защиты ручки — то, что сверяют списки выше. */
interface RouteMarks {
    /** Ручка под PortalSessionGuard (пометка на методе или на классе). */
    guarded: boolean;
    /** Пометка «проверять всегда». */
    enforce: boolean | undefined;
    /** Пометка «Смотреть как…»: `false` — закрыт. */
    viewAs: boolean | undefined;
    /** Перехватчики модуля, сверяющие запрос с сессией, по порядку. */
    sessionChecks: string[];
}

const CONTROLLERS: Ctor[] = [
    DataImportController,
    DataImportReviewController,
    DataImportSessionController,
    DataImportWriteController,
];

const SESSION_INTERCEPTORS: Ctor[] = [
    DataImportReadSessionInterceptor,
    DataImportUploadSessionInterceptor,
];

/** Читает пометки так же, как guard: метод главнее класса. */
const reflector = new Reflector();

const listOf = (key: string, target: object): unknown[] =>
    (Reflect.getMetadata(key, target) as unknown[] | undefined) ?? [];

const pathOf = (target: object): string =>
    (
        (Reflect.getMetadata(PATH_METADATA, target) as string | undefined) ?? ''
    ).replace(/^\/+|\/+$/g, '');

/** Все методы контроллера с HTTP-маршрутом — без списка имён. */
function routesOf(controller: Ctor): Route[] {
    const proto = controller.prototype as object;
    return Object.getOwnPropertyNames(proto).flatMap(name => {
        const handler = Object.getOwnPropertyDescriptor(proto, name)
            ?.value as unknown;
        if (typeof handler !== 'function') return [];
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
            | RequestMethod
            | undefined;
        if (method === undefined) return [];
        const path = [pathOf(controller), pathOf(handler)]
            .filter(part => part.length > 0)
            .join('/');
        return [
            {
                route: `${RequestMethod[method]} ${path}`,
                handler: handler as Handler,
                controller,
            },
        ];
    });
}

function marksOf({ handler, controller }: Route): RouteMarks {
    const targets = [handler, controller];
    return {
        guarded: targets.some(target =>
            listOf(GUARDS_METADATA, target).includes(PortalSessionGuard),
        ),
        enforce: reflector.getAllAndOverride<boolean | undefined>(
            PORTAL_SESSION_ENFORCE_KEY,
            targets,
        ),
        viewAs: reflector.getAllAndOverride<boolean | undefined>(
            PORTAL_SESSION_VIEW_AS_KEY,
            targets,
        ),
        sessionChecks: SESSION_INTERCEPTORS.filter(interceptor =>
            listOf(INTERCEPTORS_METADATA, handler).includes(interceptor),
        ).map(interceptor => interceptor.name),
    };
}

/** Описание ответа 403 ручки в Swagger. */
function forbiddenOf({ handler }: Route): string | undefined {
    const responses = Reflect.getMetadata(DECORATORS.API_RESPONSE, handler) as
        | Record<string, { description?: string }>
        | undefined;
    return responses?.['403']?.description;
}

describe('«Загрузка данных»: сессия портала на ручках', () => {
    const routes = CONTROLLERS.flatMap(routesOf);

    const routeOf = (name: string): Route => {
        const found = routes.find(item => item.route === name);
        if (!found) throw new Error(`Ручки нет в контроллерах: ${name}`);
        return found;
    };

    it('каждая ручка контроллеров раздела явно отнесена к пишущим, загрузке, читающим или открытым', () => {
        expect(routes.map(item => item.route).sort()).toEqual(
            [
                ...WRITE_ROUTES,
                ...UPLOAD_ROUTES,
                ...READ_ROUTES,
                ...OPEN_ROUTES,
            ].sort(),
        );
    });

    it.each(WRITE_ROUTES)(
        '%s — пишет: сессия проверяется всегда, «Смотреть как…» закрыт',
        name => {
            expect(marksOf(routeOf(name))).toEqual({
                guarded: true,
                enforce: true,
                viewAs: false,
                sessionChecks: [],
            });
        },
    );

    it.each(UPLOAD_ROUTES)(
        '%s — пишет: сессия проверяется всегда, тело сверяется после разбора multipart',
        name => {
            const route = routeOf(name);
            expect(marksOf(route)).toEqual({
                guarded: true,
                enforce: true,
                viewAs: false,
                sessionChecks: [DataImportUploadSessionInterceptor.name],
            });
            // Сверка — последним перехватчиком: до неё тело должен разобрать
            // FileInterceptor.
            const interceptors = listOf(INTERCEPTORS_METADATA, route.handler);
            expect(interceptors).toHaveLength(2);
            expect(interceptors[1]).toBe(DataImportUploadSessionInterceptor);
        },
    );

    it.each(READ_ROUTES)(
        '%s — читает данные клиента: сессия проверяется всегда, портал из query сверяется, «Смотреть как…» открыт',
        name => {
            const route = routeOf(name);
            expect(marksOf(route)).toEqual({
                guarded: true,
                enforce: true,
                viewAs: undefined,
                sessionChecks: [DataImportReadSessionInterceptor.name],
            });
            expect(forbiddenOf(route)).toBe(
                DATA_IMPORT_READ_FORBIDDEN_DESCRIPTION,
            );
        },
    );

    it.each(OPEN_ROUTES)(
        '%s — открыта без сессии: данных клиента в ответе нет',
        name => {
            expect(marksOf(routeOf(name))).toEqual({
                guarded: false,
                enforce: undefined,
                viewAs: undefined,
                sessionChecks: [],
            });
        },
    );

    it('откат: одно описание 403 в Swagger называет обе причины — чужую сессию и не свою загрузку', () => {
        const description = forbiddenOf(
            routeOf('POST data-import/:importId/rollback'),
        );

        expect(description).toContain(
            PORTAL_SESSION_VIEW_AS_FORBIDDEN_DESCRIPTION,
        );
        expect(description).toContain(DATA_IMPORT_ROLLBACK_FORBIDDEN);
    });
});
