import 'reflect-metadata';
import {
    GLOBAL_MODULE_METADATA,
    GUARDS_METADATA,
} from '@nestjs/common/constants';
import {
    PORTAL_SESSION_VIEW_AS_CHECK,
    PORTAL_SESSION_VIEW_AS_KEY,
    PortalSessionGuard,
} from '@lib/auth';
import { KpiReportSalesModule } from '../../kpi-report-sales.module';
import { PortalSessionViewAsModule } from '../portal-session-view-as.module';
import { SuperUserViewAsCheck } from '../super-user-view-as.check';

/**
 * Проводка порта в приложении: PortalSessionViewAsModule подключён в
 * корне и глобален, а значит виден guard'у в каждом модуле дерева, чей
 * контроллер стоит под PortalSessionGuard. Среди них есть и модули без
 * импорта PortalSessionModule (план-факт: AuthTokenService приходит из
 * глобального AuthModule) — поэтому порт не привязан к импорту
 * PortalSessionModule, а глобален.
 */

type Ctor = abstract new (...args: never[]) => unknown;

interface ModuleNode {
    module: Ctor;
    imports: unknown[];
    providers: unknown[];
    controllers: Ctor[];
}

const isCtor = (item: unknown): item is Ctor => typeof item === 'function';

const isObject = (item: unknown): item is Record<string, unknown> =>
    typeof item === 'object' && item !== null;

const meta = (key: string, target: object): unknown[] =>
    (Reflect.getMetadata(key, target) as unknown[] | undefined) ?? [];

/** Класс модуля, динамический модуль (forRoot) или forwardRef → узел. */
function toNode(raw: unknown): ModuleNode | null {
    const item =
        isObject(raw) && typeof raw.forwardRef === 'function'
            ? (raw.forwardRef as () => unknown)()
            : raw;
    if (isObject(item) && isCtor(item.module)) {
        const extra = (key: string): unknown[] =>
            Array.isArray(item[key]) ? (item[key] as unknown[]) : [];
        return {
            module: item.module,
            imports: [...meta('imports', item.module), ...extra('imports')],
            providers: [
                ...meta('providers', item.module),
                ...extra('providers'),
            ],
            controllers: [
                ...meta('controllers', item.module),
                ...extra('controllers'),
            ].filter(isCtor),
        };
    }
    if (!isCtor(item)) return null;
    return {
        module: item,
        imports: meta('imports', item),
        providers: meta('providers', item),
        controllers: meta('controllers', item).filter(isCtor),
    };
}

/** Все модули дерева приложения (динамические — отдельными узлами). */
function graphOf(root: Ctor): ModuleNode[] {
    const nodes: ModuleNode[] = [];
    const seen = new Set<unknown>();
    const queue: unknown[] = [root];
    while (queue.length > 0) {
        const raw = queue.shift();
        if (seen.has(raw)) continue;
        seen.add(raw);
        const node = toNode(raw);
        if (!node) continue;
        nodes.push(node);
        queue.push(...node.imports);
    }
    return nodes;
}

interface GuardedHandler {
    /** «Контроллер.метод». */
    name: string;
    /** «Смотреть как…» закрыт пометкой `viewAs: false`. */
    viewAsClosed: boolean;
}

const hasSessionGuard = (target: object): boolean =>
    meta(GUARDS_METADATA, target).includes(PortalSessionGuard);

/** Ручки контроллера под PortalSessionGuard (на методе или на классе). */
function guardedHandlersOf(controller: Ctor): GuardedHandler[] {
    const proto = controller.prototype as object;
    const onClass = hasSessionGuard(controller);
    return Object.getOwnPropertyNames(proto)
        .filter(name => name !== 'constructor')
        .flatMap(name => {
            const handler = Object.getOwnPropertyDescriptor(proto, name)
                ?.value as unknown;
            if (typeof handler !== 'function') return [];
            if (!onClass && !hasSessionGuard(handler)) return [];
            const closed = [handler, controller].some(
                target =>
                    Reflect.getMetadata(PORTAL_SESSION_VIEW_AS_KEY, target) ===
                    false,
            );
            return [
                { name: `${controller.name}.${name}`, viewAsClosed: closed },
            ];
        });
}

const usesSessionGuard = (controller: Ctor): boolean =>
    guardedHandlersOf(controller).length > 0;

/**
 * Все ручки под guard'ом сессии делятся на два полных списка ниже. Любая
 * новая ручка под guard'ом (и снятие или установка `viewAs: false`)
 * роняет спеку: разработчик явно относит её к закрытым или открытым.
 *
 * Закрытые — пишущие (БД, Битрикс, сообщения, сброс кэша), помечены
 * `viewAs: false`: «Смотреть как…» на них не действует.
 */
const VIEW_AS_CLOSED_HANDLERS = [
    'AiAnalyticsController.addFeedback',
    'AiAnalyticsController.push',
    'AiAnalyticsController.resetCache',
    'AiAnalyticsOverviewController.saveSettings',
    'AiAnalyticsOwnerReportController.send',
    'AiAnalyticsRopMarkController.pick',
    'AiAnalyticsRopMarkController.save',
    'DataImportController.preview',
    'DataImportSessionController.cancel',
    'DataImportSessionController.startDuplicates',
    'DataImportWriteController.rollback',
    'DataImportWriteController.start',
    'PlanDaysController.deleteOverride',
    'PlanDaysController.saveDay',
    'PlanDaysController.saveOverride',
    'PlanMirrorController.run',
    'PlanNormsCommonController.apply',
    'PlanNormsCommonController.preview',
    'PlanNormsController.add',
    'PlanNormsController.delete',
    'PlanNormsController.importLegacy',
    'PlansController.saveConfig',
    'PlansController.saveTargets',
    'PortalViewController.saveView',
];

/**
 * Открытые — только чтение (в том числе с forceRefresh и постановкой
 * расчёта в очередь, который пишет лишь кэш): «Смотреть как…» разрешён.
 */
const VIEW_AS_OPEN_HANDLERS = [
    'AiAnalyticsAboutController.getAbout',
    'AiAnalyticsBriefController.getBrief',
    'AiAnalyticsController.getAgenda',
    'AiAnalyticsController.getPulse',
    'AiAnalyticsController.getSettings',
    'AiAnalyticsController.listFeedback',
    'AiAnalyticsDossierController.getDossier',
    'AiAnalyticsForecastController.getForecast',
    'AiAnalyticsOverviewController.getAttention',
    'AiAnalyticsOverviewController.getByType',
    'AiAnalyticsOverviewController.getOverview',
    'AiAnalyticsOwnerReportController.get',
    'AiAnalyticsOwnerReportController.pdf',
    'AiAnalyticsPlanController.getDailyPlan',
    'AiAnalyticsPlanFactController.getPlanFact',
    'AiAnalyticsRopMarkController.list',
    'AiAnalyticsStyleController.getStyleProfile',
    'CallPageLinksController.getLinks',
    'CallsListController.getList',
    'DataImportReviewController.getColumns',
    'DataImportReviewController.getEmployees',
    'DataImportSessionController.getPreview',
    'DataImportSessionController.getStatus',
    'DataImportWriteController.getList',
    'DataImportWriteController.getPreflight',
    'DealMovementVitrinaController.getDeals',
    'DealMovementVitrinaController.getOverview',
    'KpiDigestTasksController.tasks',
    'PlanDaysController.calendar',
    'PlanDaysController.period',
    'PlanNormsController.list',
    'PlansController.getConfig',
    'PlansController.getTargets',
    'PortalViewController.getView',
];

const providesViewAs = (provider: unknown): boolean =>
    isObject(provider) && provider.provide === PORTAL_SESSION_VIEW_AS_CHECK;

describe('kpi-report-sales: проводка порта «Смотреть как…»', () => {
    const graph = graphOf(KpiReportSalesModule);

    it('корень подключает глобальный модуль порта', () => {
        expect(meta('imports', KpiReportSalesModule)).toContain(
            PortalSessionViewAsModule,
        );
        expect(
            Reflect.getMetadata(
                GLOBAL_MODULE_METADATA,
                PortalSessionViewAsModule,
            ),
        ).toBe(true);
        expect(meta('exports', PortalSessionViewAsModule)).toContain(
            PORTAL_SESSION_VIEW_AS_CHECK,
        );
        expect(meta('providers', PortalSessionViewAsModule)).toContainEqual({
            provide: PORTAL_SESSION_VIEW_AS_CHECK,
            useClass: SuperUserViewAsCheck,
        });
    });

    it('порт объявлен в дереве один раз — ни один модуль его не перекрывает', () => {
        const owners = graph
            .filter(node => node.providers.some(providesViewAs))
            .map(node => node.module.name);
        expect(owners).toEqual([PortalSessionViewAsModule.name]);
    });

    it('модули с ручками под guard сессии — все в том же дереве, что и глобальный порт', () => {
        const guarded = [
            ...new Set(
                graph
                    .filter(node => node.controllers.some(usesSessionGuard))
                    .map(node => node.module.name),
            ),
        ].sort();

        expect(guarded).toEqual(
            expect.arrayContaining([
                'AiAnalyticsAboutModule',
                'AiAnalyticsModule',
                'AiAnalyticsPlanFactModule',
                'PortalViewModule',
            ]),
        );
        expect(guarded.length).toBeGreaterThanOrEqual(10);
    });

    it('каждая ручка под guard сессии явно отнесена к закрытым или открытым', () => {
        const handlers = [
            ...new Map(
                graph
                    .flatMap(node => node.controllers)
                    .flatMap(guardedHandlersOf)
                    .map(handler => [handler.name, handler] as const),
            ).values(),
        ];
        const closed = handlers
            .filter(handler => handler.viewAsClosed)
            .map(handler => handler.name)
            .sort();
        const open = handlers
            .filter(handler => !handler.viewAsClosed)
            .map(handler => handler.name)
            .sort();

        expect(closed).toEqual([...VIEW_AS_CLOSED_HANDLERS].sort());
        expect(open).toEqual([...VIEW_AS_OPEN_HANDLERS].sort());
    });
});
