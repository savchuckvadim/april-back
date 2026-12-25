import { ETimeZone } from '@lib/shared/lib/date';
import {
    createFakeListBitrix,
    listRows,
    type FakeListAnswer,
    type FakeListCommand,
} from '../../../shared/__tests__/fixtures/fake-list-bitrix.fixture';
import { ReportResultCacheService } from '../../cache/report-result-cache.service';
import type { KpiTaskStoreSourcePort } from '../../../task-store/source';
import type { ReportGetFiltersDto } from '../../dto/kpi-report-request.dto';
import type { KpiReportPartialResult } from '../../types/kpi-report-partial.type';
import {
    KpiReportExtrasLoader,
    type KpiTasksOverdueCounts,
} from '../../use-cases/kpi-report-extras.loader';
import { ReportKpiUseCase } from '../../use-cases/kpi-report.use-case';
import {
    memoryDayStore,
    STORE_DUE_NOW,
    type MemoryDayStoreOptions,
} from './memory-day-store.fixture';

/** Воронеж: отчёт с сентября по конец года. */
export const STORE_DUE_DOMAIN = 'garantservisvoronezh.bitrix24.ru';
export const STORE_DUE_FROM = '2026-09-01';
export const STORE_DUE_TO = '2026-12-31';

const RESULT_KEY_PREFIX = 'v3:result:';
/** Команды «К исполнению» — по сотруднику. */
export const DUE_COMMAND_PREFIX = 'due_user_';

const PLAN_DATE_FIELD = {
    code: 'sales_kpi_plan_date',
    bitrixCamelId: 'PROPERTY_104',
};

/** Список KPI: (план|факт|перенос) × (звонок|презентация) и дата плана. */
const KPI_LIST = {
    bitrixId: '55',
    bitrixfields: [
        {
            code: 'sales_kpi_event_action',
            bitrixCamelId: 'PROPERTY_100',
            items: [
                { code: 'plan', name: 'План', bitrixId: 11 },
                { code: 'done', name: 'Факт', bitrixId: 12 },
                { code: 'pound', name: 'Перенос', bitrixId: 13 },
            ],
        },
        {
            code: 'sales_kpi_event_type',
            bitrixCamelId: 'PROPERTY_101',
            items: [
                { code: 'call', name: 'Звонок', bitrixId: 21 },
                { code: 'presentation', name: 'Презентация', bitrixId: 22 },
            ],
        },
        { code: 'sales_kpi_responsible', bitrixCamelId: 'PROPERTY_102' },
        { code: 'sales_kpi_event_date', bitrixCamelId: 'PROPERTY_103' },
        PLAN_DATE_FIELD,
    ],
};

/** В Битриксе — другие числа: по ним видно, откуда колонка. */
export const BITRIX_CALLS_DONE = 9;
export const BITRIX_DUE_CALLS = 7;
export const BITRIX_DUE_PRESENTATIONS = 60;
const BITRIX_DUE_ROWS = [
    ...listRows(1, BITRIX_DUE_CALLS, { PROPERTY_101: '21' }),
    ...listRows(100, BITRIX_DUE_PRESENTATIONS, { PROPERTY_101: '22' }),
];

export interface StoreDueOptions extends MemoryDayStoreOptions {
    dueEnabled?: boolean;
    /** Чтение «Просрочено (задачи)» из Битрикса; нет — колонка выключена. */
    tasks?: () => Promise<KpiTasksOverdueCounts>;
    /** Хранилище задач (колонка «Просрочено (задачи)» — из него). */
    taskStore?: KpiTaskStoreSourcePort;
    /** Ответ Битрикса на команду «К исполнению» по номеру обращения (с 1). */
    dueAnswer?: (attempt: number) => FakeListAnswer;
    period?: { from: string; to: string };
}

const filters = (from: string, to: string): ReportGetFiltersDto =>
    ({
        dateFrom: from,
        dateTo: to,
        userIds: ['1'],
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
        userFieldId: '',
        dateFieldId: '',
        actionFieldId: '',
        currentActions: {},
    }) as ReportGetFiltersDto;

/** Запись конверта результата в кэш. */
interface MemoryWrite {
    key: string;
    data: { status: string };
    ttlSeconds: number;
}

/**
 * Отчёт за период поверх настоящих ворот и источника хранилища; Битрикс и
 * кэш — в памяти. `steps` — что происходило по порядку: `partial`/`ready`
 * (запись конверта), `due`/`events` (батч в Битрикс), `tasks` (задачи
 * дочитаны).
 */
export async function setupStoreDue(options: StoreDueOptions = {}) {
    const steps: string[] = [];
    let dueAttempts = 0;
    const answerOf = ({ key, params }: FakeListCommand): FakeListAnswer => {
        if (!key.startsWith(DUE_COMMAND_PREFIX)) {
            return { total: BITRIX_CALLS_DONE };
        }
        const filter = params.filter as Record<string, unknown>;
        if (filter['>ID'] === undefined) dueAttempts += 1;
        return options.dueAnswer?.(dueAttempts) ?? { rows: BITRIX_DUE_ROWS };
    };
    const { api, batches } = createFakeListBitrix(answerOf);
    const send = api.callBatchWithConcurrency.getMockImplementation();
    api.callBatchWithConcurrency.mockImplementation(() => {
        const sent = send?.() ?? Promise.resolve([]);
        const [first] = batches[batches.length - 1];
        steps.push(first.key.startsWith(DUE_COMMAND_PREFIX) ? 'due' : 'events');
        return sent;
    });
    const pbx = {
        init: () =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api },
                PortalModel: {
                    getHook: () => 'https://hook',
                    getListByCode: (code: string) =>
                        code === 'sales_kpi' ? KPI_LIST : undefined,
                    getConfiguredSalesTaskGroupId: () => 89,
                    getTimezone: () => ETimeZone.EUROPE_MOSCOW,
                },
            }),
    };
    const writes: MemoryWrite[] = [];
    const appCache = {
        set: (write: MemoryWrite) => {
            if (write.key.startsWith(RESULT_KEY_PREFIX)) {
                writes.push(write);
                steps.push(write.data.status);
            }
            return Promise.resolve();
        },
        get: () => Promise.resolve(null),
    };
    const { tasks } = options;
    const tasksSpy = jest.spyOn(
        KpiReportExtrasLoader.prototype,
        'tasksOverdue',
    );
    if (tasks) {
        tasksSpy.mockImplementation(async () => {
            const counts = await tasks();
            steps.push('tasks');
            return counts;
        });
    }
    const dayStore = memoryDayStore(options);
    const partials: KpiReportPartialResult[] = [];
    const useCase = new ReportKpiUseCase();
    await useCase.init(
        STORE_DUE_DOMAIN,
        pbx as never,
        new ReportResultCacheService(appCache as never),
        {
            dueEnabled: options.dueEnabled !== false,
            tasksOverdueEnabled:
                tasks !== undefined || options.taskStore !== undefined,
        },
        dayStore.source,
        options.taskStore,
    );
    const { from, to } = options.period ?? {
        from: STORE_DUE_FROM,
        to: STORE_DUE_TO,
    };
    /** `progressive` false — клиент без промежуточных ответов. */
    const generate = (progressive = true) =>
        useCase.generateKpiReport(filters(from, to), STORE_DUE_NOW, {
            dayStore: true,
            topUpWait: 'long',
            ...(progressive
                ? {
                      onPartial: (partial: KpiReportPartialResult) => {
                          partials.push(partial);
                          return Promise.resolve();
                      },
                  }
                : {}),
        });
    /** Ключи всех команд, ушедших в Битрикс. */
    const commandKeys = (): string[] =>
        batches.flatMap(batch => batch.map(({ key }) => key));
    return {
        ...dayStore,
        useCase,
        generate,
        steps,
        writes,
        partials,
        batches,
        commandKeys,
    };
}

/** Числа первой строки отчёта: код колонки → число. */
export const countsOf = (
    report: readonly { kpi: { id: string; count: number }[] }[],
): Map<string, number> =>
    new Map(report[0].kpi.map(kpi => [kpi.id, kpi.count]));
