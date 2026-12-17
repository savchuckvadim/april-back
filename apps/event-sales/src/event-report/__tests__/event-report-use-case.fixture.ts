import { EventReportUseCase } from '../use-cases/event-report.use-case';
import { NO_REPORT_TAKEOVER } from '../services/takeover/takeover.settings';
import { EEventReportEntityType } from '../services/init/event-report-init.types';

/**
 * Use-case отчёта на заглушках зависимостей — для спек, которые проверяют
 * маршрут основной пачки (а не бизнес-логику: её закрывают спеки сервисов).
 * Flow-сервисы каждая спека мокает сама (`jest.mock` поднимается только
 * внутри своего файла).
 */
type Deps = ConstructorParameters<typeof EventReportUseCase>;

const DOMAIN = 'portal.bitrix24.ru';

/** Минимальный DTO: всё остальное читают замоканные flow-сервисы. */
export const useCaseDto = {
    domain: DOMAIN,
    operationId: 'op-1',
} as unknown as Parameters<EventReportUseCase['execute']>[0];

export interface UseCaseHarnessInput {
    /** Фейковый Битрикс: use-case берёт из него `api.callBatchWithConcurrency`. */
    readonly bitrix: object;
    /** Координатор сайд-очередей — сюда приезжает ответ основной пачки. */
    readonly dispatch: (input: Record<string, unknown>) => Promise<void>;
}

export const buildEventReportUseCase = ({
    bitrix,
    dispatch,
}: UseCaseHarnessInput): EventReportUseCase => {
    const portal = {
        getPortal: () => ({ domain: DOMAIN }),
        getEntityFieldByCode: () => undefined,
        getFieldBitrixId: () => null,
    };
    return new EventReportUseCase(
        {
            init: () => Promise.resolve({ bitrix, PortalModel: portal }),
        } as unknown as Deps[0],
        {
            loadContext: () =>
                Promise.resolve({
                    entityId: 42,
                    entityType: EEventReportEntityType.COMPANY,
                }),
        } as unknown as Deps[1],
        { resolve: () => Promise.resolve({}) } as unknown as Deps[2],
        // Настройки портала: дефолты схемы, чек-листы выключены.
        {
            fieldPolicy: () =>
                Promise.resolve({
                    calculatedNextEvent: false,
                    resetOnFinal: false,
                }),
            stageRule: () => Promise.resolve({ refineStageOnPlan: false }),
            postFail: () =>
                Promise.resolve({
                    enabled: false,
                    assignUserId: 0,
                    companyDateTextField: '',
                }),
            taskChecklistEnabled: () => Promise.resolve(false),
            // «ОП Текущая история работы» — новый формат.
            opHistoryLegacy: () => Promise.resolve(false),
            // Перехват клиента выключен: ботов нет, force выключен.
            takeoverSettings: () => Promise.resolve(NO_REPORT_TAKEOVER),
            // Закрытие лидов по итогу работы выключено.
            leadClosingEnabled: () => Promise.resolve(false),
            // Название новой основной — по клиенту (дефолт схемы).
            baseDealTitleAssign: () => Promise.resolve(true),
            // Компания уходит к ответственному работы (дефолт схемы).
            companyFollowsWork: () => Promise.resolve(true),
            // Каталог признаков событий пуст.
            eventTags: () => Promise.resolve([]),
            // «Взят в работу»: пауза по умолчанию схемы.
            takenToWorkPauseDays: () => Promise.resolve(90),
            // Автопризнаки по истории выключены (умолчание схемы).
            kpiHistorySignsEnabled: () => Promise.resolve(false),
        } as unknown as Deps[3],
        { dispatch } as unknown as Deps[4],
        // Режим руководителя выключен: обычный отчёт.
        {
            resolve: () => Promise.resolve(null),
            notify: () => Promise.resolve(),
        } as unknown as Deps[5],
        // Кэш предикта стадии: отчёту нужен только сброс после батча.
        { invalidate: () => Promise.resolve() } as unknown as Deps[6],
        // Смарты перехвата: без перехвата не читаются.
        {
            resolve: () => Promise.resolve({ pres: null, zpr: null }),
        } as unknown as Deps[7],
    );
};
