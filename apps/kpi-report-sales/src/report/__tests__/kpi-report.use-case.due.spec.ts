import { Logger } from '@nestjs/common';
import {
    createFakeListBitrix,
    listRows,
    type FakeListAnswer,
} from '../../shared/__tests__/fixtures/fake-list-bitrix.fixture';
import type { ReportGetFiltersDto } from '../dto/kpi-report-request.dto';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import { IncompleteBatchError } from '../../shared/lib/batch-completeness.util';
import { KPI_REPORT_DUE_ROWS_CAP } from '../constants/report-queue.const';
import { ReportKpiUseCase } from '../use-cases/kpi-report.use-case';

/**
 * Портал с заявкой с сайта, входящим звонком, переносом и полем даты
 * следующей коммуникации («К исполнению»). Основной батч:
 * call, site, presentation, presentation_uniq × plan/done — 8 команд на
 * сотрудника; входящий звонок — в команде звонка.
 */
const listFixture = (withPlanDate = true) => ({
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
                { code: 'come_call', name: 'Входящий звонок', bitrixId: 24 },
                { code: 'site', name: 'Заявка с сайта', bitrixId: 23 },
                { code: 'presentation', name: 'Презентация', bitrixId: 22 },
                { code: 'presentation_uniq', name: 'Уникальная', bitrixId: 25 },
            ],
        },
        { code: 'sales_kpi_responsible', bitrixCamelId: 'PROPERTY_102' },
        { code: 'sales_kpi_event_date', bitrixCamelId: 'PROPERTY_103' },
        ...(withPlanDate
            ? [{ code: 'sales_kpi_plan_date', bitrixCamelId: 'PROPERTY_104' }]
            : []),
        { code: 'sales_kpi_crm', bitrixCamelId: 'PROPERTY_105' },
        { code: 'sales_kpi_crm_company', bitrixCamelId: 'PROPERTY_106' },
        { code: 'sales_kpi_crm_contact', bitrixCamelId: 'PROPERTY_107' },
    ],
});

const MAIN_TOTALS: Record<string, number> = {
    user_1_action_call_plan: 3,
    user_1_action_call_done: 2,
    user_1_action_site_plan: 2,
    user_1_action_site_done: 1,
    user_1_action_presentation_plan: 1,
    user_1_action_presentation_done: 4,
    user_1_action_presentation_uniq_plan: 0,
    user_1_action_presentation_uniq_done: 0,
};

/** Запись «К исполнению»: тип (и привязки к CRM, которые отчёт не читает) в формате ответа Битрикса. */
function dueRow(
    id: number,
    typeId: number,
    props: { crm?: string[]; company?: string } = {},
): ListElementRow {
    const row: ListElementRow = {
        ID: String(id),
        PROPERTY_101: { [`90${id}`]: String(typeId) },
    };
    if (props.crm) {
        row.PROPERTY_105 = Object.fromEntries(
            props.crm.map((ref, index) => [String(1000 + index), ref]),
        );
    }
    if (props.company) row.PROPERTY_106 = { [`91${id}`]: props.company };
    return row;
}

/** Записи сотрудника 1: три звонка (два по одной сделке), две заявки, две презентации; уникальная и неизвестный тип — не в группах. */
const DUE_ROWS: ListElementRow[] = [
    dueRow(1, 21, { crm: ['D_5'] }),
    dueRow(2, 21, { crm: ['D_5'] }),
    dueRow(3, 24, { crm: ['L_7'] }),
    dueRow(4, 23, { company: '9' }),
    dueRow(5, 23, { crm: ['CO_9'] }),
    dueRow(6, 22),
    dueRow(7, 22, { crm: ['D_5'] }),
    dueRow(8, 25),
    dueRow(9, 99),
];

/**
 * api копит команды и отвечает на батч по ключам: основным — total из
 * карты, «К исполнению» (due_user_*) — страницами строк по курсору.
 */
function createMocks(
    due: Record<string, FakeListAnswer> = {},
    list: ReturnType<typeof listFixture> = listFixture(),
) {
    const { api, batches } = createFakeListBitrix(({ key }) =>
        key.startsWith('due_user_')
            ? (due[key.split('__')[0]] ?? {})
            : { total: MAIN_TOTALS[key] ?? 0 },
    );
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                portal: { id: 1 },
                bitrix: { api },
                PortalModel: {
                    getHook: () => 'https://hook',
                    getListByCode: (code: string) =>
                        code === 'sales_kpi' ? list : undefined,
                },
            }),
        ),
    };
    const cache = { setReady: jest.fn(() => Promise.resolve(undefined)) };
    return { api, pbx, cache, batches };
}

/** На одну запись больше предохранителя, все — звонки. */
const OVER_CAP_ROWS = listRows(1, KPI_REPORT_DUE_ROWS_CAP + 1, {
    PROPERTY_101: '21',
});

const filters = (): ReportGetFiltersDto =>
    ({
        dateFrom: '2026-06-01',
        dateTo: '2026-06-01',
        departament: [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }],
    }) as ReportGetFiltersDto;

async function generate(
    mocks: ReturnType<typeof createMocks>,
    dueEnabled?: boolean,
) {
    const useCase = new ReportKpiUseCase();
    await useCase.init(
        'example.bitrix24.ru',
        mocks.pbx as never,
        mocks.cache as never,
        dueEnabled === undefined ? undefined : { dueEnabled },
    );
    const report = await useCase.generateKpiReport(filters());
    return new Map(report[0].kpi.map(kpi => [kpi.id, kpi.count]));
}

const dueCommand = (mocks: ReturnType<typeof createMocks>) =>
    mocks.api.addCmdBatch.mock.calls.find(call => call[0] === 'due_user_1');

describe('ReportKpiUseCase: заявка с сайта и входящий звонок', () => {
    it('заявка — свои колонки и входит в «План» и «Результативные» вместе со звонком и презентацией', async () => {
        const kpi = await generate(createMocks());

        expect(kpi.get('site_plan')).toBe(2);
        expect(kpi.get('site_done')).toBe(1);
        expect(kpi.get('result_communication_plan')).toBe(3 + 2 + 1);
        expect(kpi.get('result_communication_done')).toBe(2 + 1 + 4);
    });

    it('входящий звонок попадает в команду звонка (IN по всем типам группы), своей команды у него нет', async () => {
        const mocks = createMocks();
        await generate(mocks);

        const keys = mocks.api.addCmdBatch.mock.calls.map(call => call[0]);
        expect(keys).toEqual(Object.keys(MAIN_TOTALS));
        const callPlan = mocks.api.addCmdBatch.mock.calls.find(
            call => call[0] === 'user_1_action_call_plan',
        );
        expect(callPlan?.[2]).toEqual(
            expect.objectContaining({
                filter: expect.objectContaining({
                    PROPERTY_101: [21, 24],
                    PROPERTY_100: 11,
                }) as Record<string, unknown>,
            }),
        );
        const sitePlan = mocks.api.addCmdBatch.mock.calls.find(
            call => call[0] === 'user_1_action_site_plan',
        );
        expect(sitePlan?.[2]).toEqual(
            expect.objectContaining({
                filter: expect.objectContaining({ PROPERTY_101: 23 }) as Record<
                    string,
                    unknown
                >,
            }),
        );
    });
});

describe('ReportKpiUseCase: «К исполнению»', () => {
    it('выключено (по умолчанию): один батч, команд «К исполнению» нет, колонок *_due нет', async () => {
        const mocks = createMocks({ due_user_1: { rows: DUE_ROWS } });
        const kpi = await generate(mocks);

        expect(mocks.api.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect(dueCommand(mocks)).toBeUndefined();
        expect([...kpi.keys()].some(id => id.endsWith('_due'))).toBe(false);
    });

    it('включено: второй батч на сотрудника — план и перенос, окно по дате следующей коммуникации, без даты события', async () => {
        const mocks = createMocks({ due_user_1: { rows: DUE_ROWS } });
        await generate(mocks, true);

        expect(mocks.api.callBatchWithConcurrency).toHaveBeenCalledTimes(2);
        expect(mocks.api.callBatchWithConcurrency).toHaveBeenLastCalledWith(1, {
            strict: true,
        });
        const command = dueCommand(mocks);
        expect(command?.[1]).toBe('lists.element.get');
        const params = command?.[2] as {
            filter: Record<string, unknown>;
            select: string[];
        };
        expect(params.filter).toEqual({
            PROPERTY_102: '1',
            PROPERTY_100: ['11', '13'],
            PROPERTY_101: ['21', '24', '23', '22'],
            '>=PROPERTY_104': '01.06.2026',
            '<PROPERTY_104': '02.06.2026',
        });
        expect(params.select).toEqual(['ID', 'PROPERTY_101']);
        // Общее число не нужно — без его подсчёта.
        expect(command?.[2]).toMatchObject({ start: -1 });
    });

    it('больше 5 000 записей у сотрудника (Воронеж: 5 536 за 4 месяца) — посчитаны все, неполных ячеек нет', async () => {
        const mocks = createMocks({
            due_user_1: { rows: listRows(1, 5_536, { PROPERTY_101: '21' }) },
        });
        const useCase = new ReportKpiUseCase();
        await useCase.init(
            'example.bitrix24.ru',
            mocks.pbx as never,
            mocks.cache as never,
            { dueEnabled: true },
        );

        const [row] = await useCase.generateKpiReport(filters());

        const counts = new Map(row.kpi.map(kpi => [kpi.id, kpi.count]));
        expect(counts.get('call_due')).toBe(5_536);
        expect(counts.get('result_communication_due')).toBe(5_536);
        expect(useCase.truncatedCells()).toEqual([]);
        // Страницы — по очереди, каждая со своим курсором.
        const [, first, second] = mocks.batches;
        expect(first.map(({ key }) => key)).toEqual(['due_user_1']);
        expect(second[0].params.filter).toMatchObject({ '>ID': 50 });
    });

    it('считается каждая запись: два плана на одну сделку — 2; сводная — сумма групп', async () => {
        const kpi = await generate(
            createMocks({ due_user_1: { rows: DUE_ROWS } }),
            true,
        );

        expect(kpi.get('call_due')).toBe(3);
        expect(kpi.get('site_due')).toBe(2);
        expect(kpi.get('presentation_due')).toBe(2);
        expect(kpi.get('result_communication_due')).toBe(7);
        // «План» и «Результативные» по дате события не меняются.
        expect(kpi.get('result_communication_plan')).toBe(6);
        expect(kpi.get('result_communication_done')).toBe(7);
    });

    it('план и перенос одного клиента (L_7 из лида и D_5,L_7 из сделки) — две записи, по клиентам не схлопывается', async () => {
        const kpi = await generate(
            createMocks({
                due_user_1: {
                    rows: [
                        dueRow(1, 21, { crm: ['L_7'] }),
                        dueRow(2, 24, { crm: ['D_5', 'L_7'] }),
                    ],
                },
            }),
            true,
        );

        expect(kpi.get('call_due')).toBe(2);
        expect(kpi.get('result_communication_due')).toBe(2);
    });

    it('порядок колонок: сводные, «К исполнению», затем действия как раньше', async () => {
        const kpi = await generate(
            createMocks({ due_user_1: { rows: DUE_ROWS } }),
            true,
        );

        expect([...kpi.keys()]).toEqual([
            'result_communication_plan',
            'result_communication_done',
            'result_communication_due',
            'call_due',
            'site_due',
            'presentation_due',
            'call_plan',
            'call_done',
            'site_plan',
            'site_done',
            'presentation_plan',
            'presentation_done',
            'presentation_uniq_plan',
            'presentation_uniq_done',
        ]);
    });

    it('ключ кэша отчёта с «К исполнению» — с хвостом due2', async () => {
        const mocks = createMocks({ due_user_1: { rows: DUE_ROWS } });
        await generate(mocks, true);

        const call = mocks.cache.setReady.mock.calls[0] as unknown as unknown[];
        expect(call[2]).toBe('v3:result:2026-06-01_2026-06-01:1:due2');
    });

    it('включено, но поля даты следующей коммуникации на портале нет — колонок нет и второго батча нет', async () => {
        const mocks = createMocks({}, listFixture(false));
        const kpi = await generate(mocks, true);

        expect(mocks.api.callBatchWithConcurrency).toHaveBeenCalledTimes(1);
        expect([...kpi.keys()].some(id => id.endsWith('_due'))).toBe(false);
    });

    it('пропавшая команда «К исполнению» — IncompleteBatchError, кэш не записан', async () => {
        const mocks = createMocks({ due_user_1: { rows: [], drop: true } });

        await expect(generate(mocks, true)).rejects.toBeInstanceOf(
            IncompleteBatchError,
        );
        expect(mocks.cache.setReady).not.toHaveBeenCalled();
    });

    it('выборка больше предохранителя — предупреждение в журнал и отчёт по учтённым строкам, не ошибка', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const mocks = createMocks({
            due_user_1: { rows: OVER_CAP_ROWS },
        });

        const kpi = await generate(mocks, true);

        expect(kpi.get('result_communication_due')).toBe(
            KPI_REPORT_DUE_ROWS_CAP,
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('показатель занижен'),
        );
        warn.mockRestore();
    });

    it('выборка больше предохранителя — все колонки «К исполнению» сотрудника в неполных ячейках; иначе их нет', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const truncatedOf = async (
            rows: ListElementRow[],
        ): Promise<string[]> => {
            const mocks = createMocks({ due_user_1: { rows } });
            const useCase = new ReportKpiUseCase();
            await useCase.init(
                'example.bitrix24.ru',
                mocks.pbx as never,
                mocks.cache as never,
                { dueEnabled: true },
            );
            await useCase.generateKpiReport(filters());
            return useCase.truncatedCells();
        };

        const cells = await truncatedOf(OVER_CAP_ROWS);
        expect(cells).toEqual(
            expect.arrayContaining([
                '1:result_communication_due',
                '1:call_due',
                '1:presentation_due',
            ]),
        );
        expect(cells.every(cell => cell.endsWith('_due'))).toBe(true);
        expect(await truncatedOf(DUE_ROWS)).toEqual([]);
        warn.mockRestore();
    });
});
