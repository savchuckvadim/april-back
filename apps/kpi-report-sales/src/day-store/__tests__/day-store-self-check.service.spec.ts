import type { ReportGetFiltersDto } from '../../report/dto/kpi-report-request.dto';
import type { ReportData } from '../../shared/dto/kpi.dto';
import {
    DayStoreSelfCheckService,
    selfCheckPeriods,
} from '../services/day-store-self-check.service';

const mockInit = jest.fn(() => Promise.resolve());
const mockGenerate = jest.fn<Promise<ReportData[]>, [ReportGetFiltersDto]>();
const mockTruncated = jest.fn(() => ['7:call_due']);
jest.mock('../../report/use-cases/kpi-report.use-case', () => ({
    ReportKpiUseCase: jest.fn().mockImplementation(() => ({
        init: mockInit,
        generateKpiReport: mockGenerate,
        truncatedCells: mockTruncated,
    })),
}));

const DOMAIN = 'april-garant.bitrix24.ru';

const REPORT = [
    {
        id: 7,
        userName: 'Анна Тестов',
        user: {},
        kpi: [{ id: 'call_done', action: {}, count: 2 }],
    },
] as unknown as ReportData[];

const setup = (users = [{ ID: '7', NAME: 'Анна', LAST_NAME: 'Тестов' }]) => {
    const structure = {
        getStructure: jest.fn(() =>
            Promise.resolve({
                salesDepartments: [{ allUsers: users }, { allUsers: users }],
            }),
        ),
    };
    const viewSettings = {
        read: jest.fn(() => Promise.resolve({ dueEnabled: true })),
    };
    const checks = {
        checkOrThrow: jest.fn(() => Promise.resolve(null)),
        unreadyDaysOf: jest.fn((): Promise<string[]> => Promise.resolve([])),
    };
    const callsChecks = {
        checkOrThrow: jest.fn(() => Promise.resolve(null)),
    };
    const service = new DayStoreSelfCheckService(
        {} as never,
        structure as never,
        viewSettings as never,
        checks as never,
        callsChecks as never,
    );
    return { service, checks, callsChecks };
};

describe('selfCheckPeriods', () => {
    it('вчера, 7 дней по вчера, месяц по вчера', () => {
        expect(selfCheckPeriods('2026-12-15')).toEqual([
            { from: '2026-12-14', to: '2026-12-14' },
            { from: '2026-12-08', to: '2026-12-14' },
            { from: '2026-12-01', to: '2026-12-14' },
        ]);
    });

    it('1-го числа месяца по вчера ещё нет — только вчера и неделя', () => {
        expect(selfCheckPeriods('2026-12-01')).toEqual([
            { from: '2026-11-30', to: '2026-11-30' },
            { from: '2026-11-24', to: '2026-11-30' },
        ]);
    });

    it('совпадающие периоды (2-го и 8-го числа) — один раз', () => {
        expect(selfCheckPeriods('2026-12-02')).toEqual([
            { from: '2026-12-01', to: '2026-12-01' },
            { from: '2026-11-25', to: '2026-12-01' },
        ]);
        expect(selfCheckPeriods('2026-12-08')).toEqual([
            { from: '2026-12-07', to: '2026-12-07' },
            { from: '2026-12-01', to: '2026-12-07' },
        ]);
    });
});

describe('DayStoreSelfCheckService', () => {
    beforeEach(() => {
        mockGenerate.mockReset();
        mockGenerate.mockResolvedValue(REPORT);
    });

    it('старый счёт тем же ReportKpiUseCase по сотрудникам ОП, сверка каждого периода', async () => {
        const { service, checks } = setup();
        await service.run(DOMAIN, '2026-12-15');

        expect(mockGenerate).toHaveBeenCalledTimes(3);
        const filters = mockGenerate.mock.calls[0][0];
        expect(filters).toEqual(
            expect.objectContaining({
                dateFrom: '2026-12-14',
                dateTo: '2026-12-14',
                userIds: ['7'],
            }),
        );
        // Повтор сотрудника в двух отделах — один раз.
        expect(filters.departament).toHaveLength(1);
        expect(checks.checkOrThrow).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                from: '2026-12-14',
                to: '2026-12-14',
                userIds: ['7'],
                view: { dueEnabled: true, tasksOverdueEnabled: false },
                baseline: {
                    users: { '7': { call_done: 2 } },
                },
                truncated: ['7:call_due'],
            }) as Record<string, unknown>,
            expect.any(Date) as Date,
            { writeCheckResult: true },
        );
    });

    it('дни периода не готовы — старый отчёт не считается впустую', async () => {
        const { service, checks } = setup();
        checks.unreadyDaysOf.mockImplementation(() =>
            Promise.resolve(['2026-12-01']),
        );
        await service.run(DOMAIN, '2026-12-15');
        expect(mockGenerate).not.toHaveBeenCalled();
        expect(checks.checkOrThrow).not.toHaveBeenCalled();
    });

    it('ошибка одного периода не останавливает остальные и не роняет самопроверку', async () => {
        const { service, checks } = setup();
        mockGenerate.mockRejectedValueOnce(new Error('batch упал'));
        await expect(
            service.run(DOMAIN, '2026-12-15'),
        ).resolves.toBeUndefined();
        expect(checks.checkOrThrow).toHaveBeenCalledTimes(2);
    });

    it('упали все периоды (в т. ч. сама сверка) — сбой самопроверки', async () => {
        const { service, checks } = setup();
        mockGenerate.mockRejectedValueOnce(new Error('batch упал'));
        checks.checkOrThrow.mockRejectedValue(new Error('база недоступна'));
        await expect(service.run(DOMAIN, '2026-12-15')).rejects.toThrow(
            'упали все периоды самопроверки (3)',
        );
    });

    it('пропущенные из-за неготовых дней не в счёт: упал единственный посчитанный период — сбой', async () => {
        const { service, checks } = setup();
        checks.unreadyDaysOf
            .mockResolvedValueOnce([])
            .mockResolvedValue(['2026-12-01']);
        mockGenerate.mockRejectedValueOnce(new Error('batch упал'));
        await expect(service.run(DOMAIN, '2026-12-15')).rejects.toThrow(
            'упали все периоды самопроверки (1)',
        );
    });

    it('все периоды пропущены (дни не готовы) — не сбой', async () => {
        const { service, checks } = setup();
        checks.unreadyDaysOf.mockResolvedValue(['2026-12-01']);
        await expect(
            service.run(DOMAIN, '2026-12-15'),
        ).resolves.toBeUndefined();
    });

    it('телефония сверяется за те же периоды; её сбой ночь не роняет', async () => {
        const { service, callsChecks } = setup();
        callsChecks.checkOrThrow.mockRejectedValueOnce(new Error('батч упал'));
        await expect(
            service.run(DOMAIN, '2026-12-15'),
        ).resolves.toBeUndefined();
        expect(callsChecks.checkOrThrow).toHaveBeenCalledTimes(3);
        expect(callsChecks.checkOrThrow).toHaveBeenCalledWith(
            DOMAIN,
            { from: '2026-12-14', to: '2026-12-14' },
            [expect.objectContaining({ ID: '7' })],
        );
    });

    it('в сверку уходят только id сотрудников, без имён', async () => {
        const { service, checks } = setup();
        await service.run(DOMAIN, '2026-12-15');
        const calls = checks.checkOrThrow.mock.calls as unknown[][];
        expect(JSON.stringify(calls[0][0])).not.toContain('Анна');
    });

    it('в отделах продаж нет сотрудников — ничего не считает', async () => {
        const { service, checks } = setup([]);
        await service.run(DOMAIN, '2026-12-15');
        expect(mockGenerate).not.toHaveBeenCalled();
        expect(checks.checkOrThrow).not.toHaveBeenCalled();
    });
});
