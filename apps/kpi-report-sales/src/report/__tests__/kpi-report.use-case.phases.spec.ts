import type { StoredReportFacts } from '../../day-store/lib/stored-report.util';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import { KpiReportExtrasLoader } from '../use-cases/kpi-report-extras.loader';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';
import { KPI_LIST_FIELDS } from './fixtures/kpi-list.fixture';

/**
 * Этапы расчёта для метрик: какие сообщаются на каждом пути и откуда числа.
 * Время здесь не проверяется — его меряет `timedKpiPhase` (своя проверка).
 */
const FACTS: StoredReportFacts = { events: [], planned: [] };

const filters = (): ReportGetFiltersDto =>
    ({
        dateFrom: '2026-06-01',
        dateTo: '2026-06-30',
        userIds: ['1'],
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
        userFieldId: '',
        dateFieldId: '',
        actionFieldId: '',
        currentActions: {},
    }) as ReportGetFiltersDto;

/** Батч, в котором ответили все накопленные команды (по нулям). */
const createApi = () => {
    const keys: string[] = [];
    return {
        addCmdBatch: jest.fn((key: string) => void keys.push(key)),
        callBatchWithConcurrency: jest.fn(() =>
            Promise.resolve([
                {
                    result: Object.fromEntries(keys.map(key => [key, []])),
                    result_total: Object.fromEntries(keys.map(key => [key, 0])),
                    result_error: [],
                    result_next: [],
                },
            ]),
        ),
    };
};

const setup = async (options: {
    dayStore: boolean;
    facts?: StoredReportFacts | null;
}) => {
    const api = createApi();
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api },
                PortalModel: {
                    getHook: () => 'https://hook',
                    getListByCode: () => ({
                        bitrixId: '55',
                        bitrixfields: KPI_LIST_FIELDS,
                    }),
                },
            }),
        ),
    };
    const store = {
        isOn: jest.fn(() => Promise.resolve(options.dayStore)),
        eventFacts: jest.fn(() => Promise.resolve(options.facts ?? null)),
        requestReread: jest.fn(() => Promise.resolve()),
    };
    jest.spyOn(
        KpiReportExtrasLoader.prototype,
        'tasksOverdue',
    ).mockResolvedValue(new Map([['1', 3]]));
    const useCase = new ReportKpiUseCase();
    await useCase.init(
        'example.bitrix24.ru',
        pbx as never,
        undefined,
        { tasksOverdueEnabled: true },
        store,
    );
    const onPhase = jest.fn<void, [string, string, number]>();
    const run = async (forceRefresh = false) => {
        await useCase.generateKpiReport(filters(), undefined, {
            forceRefresh,
            onPhase,
        });
        return onPhase.mock.calls
            .map(([phase, source]) => `${phase} ${source}`)
            .sort();
    };
    return { run, onPhase };
};

describe('ReportKpiUseCase: этапы расчёта для метрик', () => {
    afterEach(() => jest.restoreAllMocks());

    it('из хранилища: хранилище и задачи из Битрикса, батча нет', async () => {
        const { run, onPhase } = await setup({ dayStore: true, facts: FACTS });
        expect(await run()).toEqual(['store store', 'tasks_overdue bitrix']);
        expect(onPhase.mock.calls.every(([, , ms]) => ms >= 0)).toBe(true);
    });

    it('истории до периода нет: события из хранилища, «К исполнению» — этапом extras', async () => {
        const { run } = await setup({
            dayStore: true,
            facts: { events: [], planned: null },
        });
        expect(await run()).toEqual([
            'extras bitrix',
            'store mixed',
            'tasks_overdue bitrix',
        ]);
    });

    it('хранилище отказало: его время — с источником bitrix, дальше батчи', async () => {
        const { run } = await setup({ dayStore: true, facts: null });
        expect(await run()).toEqual([
            'bitrix_batch bitrix',
            'extras bitrix',
            'store bitrix',
            'tasks_overdue bitrix',
        ]);
    });

    it.each([
        ['режим не on', { dayStore: false }, false],
        ['«Пересчитать»', { dayStore: true, facts: FACTS }, true],
    ])('%s: этапа хранилища нет', async (_, options, forceRefresh) => {
        const { run } = await setup(options);
        expect(await run(forceRefresh)).toEqual([
            'bitrix_batch bitrix',
            'extras bitrix',
            'tasks_overdue bitrix',
        ]);
    });
});
