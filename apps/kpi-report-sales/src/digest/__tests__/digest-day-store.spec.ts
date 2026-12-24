import { Logger } from '@nestjs/common';
import type { KpiCallHourInput } from '@lib/kpi-day-store';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';
import type { DigestDayStorePort } from '../types/digest-day-store.type';
import type { DigestCallsPartition } from '../types/digest-partition.type';
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import { DigestCallsSource } from '../use-cases/digest-calls.source';
import { DigestUseCase } from '../use-cases/digest.use-case';
import {
    BITRIX_DAY_CALLS,
    DIGEST_STORE_DOMAIN as DOMAIN,
    STORE_DAY_HOURS,
} from './digest-day-store.fixture';
import { listElement } from './digest-list-fields.fixture';
import {
    createDigestMocks,
    DIGEST_DAY as DAY,
    digestFilters,
    mockVoxRows,
} from './digest-use-case.fixture';

/**
 * Звонки дня дайджеста из хранилища показателей по дням: режим портала
 * `on` и хранилищу можно верить (решает DayStoreReportSource — то же, что у
 * телефонии отчёта) — часы хранилища, иначе Битрикс, как раньше. Ответ
 * дайджеста на одних звонках дня — тот же. Записи «ОП KPI» — всегда
 * Битрикс (в записях дайджеста тексты, в хранилище их нет). Одна строка
 * замера этапов на генерацию.
 */

/** Закрытый день: «сейчас» — следующее утро. */
const NOW = new Date(2026, 9, 15, 10, 0, 0);
/** Партиция звонков для заглушки пути Битрикса (содержимое не важно). */
const EMPTY_CALLS_PARTITION = {} as DigestCallsPartition;
const CALLS_KEY = `v1:calls:${DAY}`;

const DAY_ROWS = [
    listElement({
        id: 1,
        userId: 42,
        type: 21,
        action: 13,
        eventDate: '14.10.2026 10:00:00',
        comment: 'Перезвонить в четверг',
    }),
    listElement({
        id: 3,
        userId: 7,
        type: 21,
        action: 14,
        eventDate: '14.10.2026 12:00:00',
        reason: 41,
    }),
];
const PLANNED_ROWS = [
    listElement({
        id: 4,
        userId: 42,
        type: 23,
        action: 11,
        eventDate: '12.10.2026 10:00:00',
        planDate: '14.10.2026 15:00:00',
    }),
];

const storePort = (
    options: {
        on?: boolean;
        hours?: KpiCallHourInput[] | null;
    } = {},
) => ({
    isOn: jest.fn(() => Promise.resolve(options.on ?? true)),
    callHoursOfDay: jest.fn(() =>
        Promise.resolve(
            options.hours === undefined ? STORE_DAY_HOURS : options.hours,
        ),
    ),
    requestReread: jest.fn(() => Promise.resolve()),
});

async function generate(
    store?: DigestDayStorePort,
    options: {
        force?: boolean;
        cache?: Record<string, unknown>;
        now?: Date;
    } = {},
) {
    const fetchCalls = mockVoxRows(BITRIX_DAY_CALLS);
    fetchCalls.mockClear();
    const mocks = createDigestMocks({
        dayRows: DAY_ROWS,
        plannedRows: PLANNED_ROWS,
        cache: options.cache,
    });
    const useCase = new DigestUseCase();
    await useCase.init(
        DOMAIN,
        mocks.pbx as never,
        mocks.partitions as never,
        undefined,
        undefined,
        store,
    );
    const report = await useCase.generate(digestFilters(['42', '7', '8']), {
        now: options.now ?? NOW,
        forceRefresh: options.force,
    });
    return { report, fetchCalls, mocks };
}

/** Ответ без момента сборки (единственное, что обязано различаться). */
const comparable = (report: KpiDigestReportDto) => ({
    ...report,
    generatedAt: '',
    dataAsOf: '',
});

/** Партиция звонков, записанная в кэш дайджеста. */
const writtenCalls = (
    mocks: ReturnType<typeof createDigestMocks>,
): DigestCallsPartition => mocks.store.get(CALLS_KEY) as DigestCallsPartition;

/** Строки замера «[digest] …» за прогон. */
const timingLines = (log: jest.SpyInstance): string[] =>
    (log.mock.calls as unknown[][])
        .map(call => String(call[0]))
        .filter(line => line.startsWith('[digest]'));

const timingPattern = (records: string, calls: string): RegExp =>
    new RegExp(
        `^\\[digest\\] ${DOMAIN} ${DAY}: записи \\d+ мс \\(${records}\\), ` +
            `звонки \\d+ мс \\(${calls}\\), задачи \\d+ мс \\(задач 0, история 0\\), ` +
            'просрочки \\d+ мс, ' +
            'презентации \\d+ мс( \\(обращений \\d+, из кэша \\d+\\))?, ' +
            'всего \\d+ мс(, готовая копия: [^;]+)?; ' +
            'выборка \\d+ \\(хэш [0-9a-f]{8}\\), в задачах \\d+, запуск обычный$',
    );

let log: jest.SpyInstance;
let warn: jest.SpyInstance;

beforeEach(() => {
    log = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
    warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe('Дайджест: звонки дня из хранилища показателей', () => {
    it('режим on, день покрыт: звонки из хранилища — дайджест тот же, что из Битрикса', async () => {
        const fromBitrix = await generate();
        const store = storePort();
        const fromStore = await generate(store);

        expect(fromStore.fetchCalls).not.toHaveBeenCalled();
        expect(store.isOn).toHaveBeenCalledWith(DOMAIN);
        expect(store.callHoursOfDay).toHaveBeenCalledWith({
            domain: DOMAIN,
            day: DAY,
            now: NOW,
            label: 'digest',
        });
        expect(comparable(fromStore.report)).toEqual(
            comparable(fromBitrix.report),
        );
        // Сверка не на пустом месте: звонки, направления, бакеты, часы.
        const summary = fromStore.report.summary;
        expect(summary.calls?.callsCount).toBe(7);
        expect(summary.callsUsersCount).toBe(2);
        const [ivan, , onlyDials] = fromStore.report.employees;
        expect(ivan.calls?.incoming).toEqual({ count: 1, seconds: 200 });
        expect(ivan.calls?.outgoing).toEqual({ count: 2, seconds: 120 });
        expect(ivan.calls?.byHour[9]).toEqual({
            hour: 9,
            calls: 2,
            seconds: 290,
        });
        expect(onlyDials.calls?.callsCount).toBe(0);
        // Записи — из Битрикса в обоих путях, с текстами.
        expect(ivan.records[0].comment).toBe('Перезвонить в четверг');
        expect(fromStore.mocks.api.call).toHaveBeenCalledTimes(2);
        // Партиция звонков легла в кэш дайджеста та же.
        expect(writtenCalls(fromStore.mocks).byUser).toEqual(
            writtenCalls(fromBitrix.mocks).byUser,
        );
    });

    it.each(['off', 'shadow'])(
        'режим %s — звонки из Битрикса, как раньше; часы хранилища не читаются',
        async () => {
            const fromBitrix = await generate();
            const store = storePort({ on: false });
            const result = await generate(store);

            expect(store.callHoursOfDay).not.toHaveBeenCalled();
            expect(result.fetchCalls).toHaveBeenCalledWith(
                result.mocks.api,
                expect.objectContaining({
                    '>CALL_START_DATE': DAY,
                    '<CALL_START_DATE': '2026-10-15',
                    '>CALL_DURATION': 0,
                }),
                expect.any(Number),
                expect.anything(),
                { portal: DOMAIN },
            );
            expect(comparable(result.report)).toEqual(
                comparable(fromBitrix.report),
            );
        },
    );

    it('день не покрыт или дочитка не свежая (хранилищу нельзя верить) — из Битрикса, ответ тот же', async () => {
        const fromBitrix = await generate();
        const store = storePort({ hours: null });
        const result = await generate(store);

        expect(store.callHoursOfDay).toHaveBeenCalledTimes(1);
        expect(result.fetchCalls).toHaveBeenCalledTimes(1);
        expect(comparable(result.report)).toEqual(
            comparable(fromBitrix.report),
        );
        expect(timingLines(log)[1]).toMatch(
            timingPattern('Битрикс', 'Битрикс'),
        );
    });

    it('«Обновить» в режиме on за сегодня — числа из Битрикса, перечитка НЕ ставится (сегодня держит дочитка, замок портала не занимаем)', async () => {
        const store = storePort();
        // Утро самого дня дайджеста по Москве: день ещё не закрыт.
        const sameDay = new Date(`${DAY}T10:00:00+03:00`);
        const fromBitrix = jest.fn(() =>
            Promise.resolve(EMPTY_CALLS_PARTITION),
        );
        const source = new DigestCallsSource(
            DOMAIN,
            store,
            fromBitrix,
            new Logger('test'),
        );

        const result = await source.build(DAY, { now: sameDay, force: true });

        expect(store.requestReread).not.toHaveBeenCalled();
        expect(store.callHoursOfDay).not.toHaveBeenCalled();
        expect(fromBitrix).toHaveBeenCalledWith(DAY);
        expect(result.source).toBe(KPI_DIGEST_SOURCES.bitrix);
    });

    it('«Обновить» в режиме on за закрытый день — как «Пересчитать» отчёта: перечитка дня в очереди хранилища, числа из Битрикса', async () => {
        const store = storePort();
        // NOW — следующий день после DAY: день дайджеста закрыт.
        const result = await generate(store, { force: true });

        expect(store.requestReread).toHaveBeenCalledWith(
            { domain: DOMAIN, from: DAY, to: DAY, now: NOW },
            'calls',
        );
        expect(store.callHoursOfDay).not.toHaveBeenCalled();
        expect(result.fetchCalls).toHaveBeenCalledTimes(1);
        expect(result.report.summary.calls?.callsCount).toBe(7);
    });

    it('сбой пути хранилища — warn и Битрикс: звонки не пропадают', async () => {
        const store = storePort();
        store.callHoursOfDay.mockRejectedValueOnce(
            new Error('база недоступна'),
        );
        const result = await generate(store);

        expect(result.fetchCalls).toHaveBeenCalledTimes(1);
        expect(result.report.summary.calls?.callsCount).toBe(7);
        expect(result.report.warnings.join(' ')).not.toContain('звонки');
        expect(warn).toHaveBeenCalledWith(
            `[${DOMAIN}] звонки за ${DAY}: хранилище не прочитано — из Битрикса: база недоступна`,
        );
    });

    it('без хранилища (прогрев, снапшот) — Битрикс, как раньше', async () => {
        const result = await generate(undefined);

        expect(result.fetchCalls).toHaveBeenCalledTimes(1);
        expect(result.report.summary.calls?.callsCount).toBe(7);
    });
});

describe('Дайджест: строка замера этапов', () => {
    it('одна строка на генерацию: записи и звонки с источником, задачи со счётчиками, просрочки, презентации, всего', async () => {
        await generate(storePort());

        const lines = timingLines(log);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(timingPattern('Битрикс', 'хранилище'));
    });

    it('партиции из кэша дайджеста — источник «кэш», ни хранилище, ни Битрикс не читаются', async () => {
        const first = await generate(storePort());
        const cache = Object.fromEntries(first.mocks.store);
        log.mockClear();
        const store = storePort();

        const second = await generate(store, { cache });

        expect(store.isOn).not.toHaveBeenCalled();
        expect(second.fetchCalls).not.toHaveBeenCalled();
        expect(second.mocks.api.call).not.toHaveBeenCalled();
        expect(timingLines(log)[0]).toMatch(timingPattern('кэш', 'кэш'));
    });
});
