import { Logger } from '@nestjs/common';
import { DEFAULT_WORK_CALENDAR } from '@lib/sales-ai-analytics';
import {
    call,
    resetCounter,
} from '@lib/sales-ai-analytics/model/owner-report/__tests__/owner-report.fixture';
import { OwnerReportJobUseCase } from '../../domain/use-cases/owner-report-job.use-case';
import type { DatedLiteRow } from '../../domain/loaders/lite-row.mapper';
import { OwnerReportMonthlyComposer } from '../owner-report-monthly.composer';
import { OwnerReportSnapshotReader } from '../owner-report-snapshot.reader';
import type { OwnerReportSources } from '../owner-report-sources.loader';
import { buildOwnerReportKey } from '../owner-report.cache-key.util';
import type { AiOwnerReportJobData } from '../owner-report.types';

/**
 * Общее для тестов джобы предварительного отчёта: хранилище снапшотов в
 * памяти, джоба с настоящими читателем и сборщиком квартала, данные джобы.
 */

export const DOMAIN = 'test.bitrix24.ru';
export const NOW = new Date('2026-11-06T09:00:00Z');

export const PRELIMINARY_KEY = buildOwnerReportKey(
    DOMAIN,
    'month',
    '2026-11',
    '2026-11-05',
);

const period = (from: string, to: string) => ({
    kind: 'month' as const,
    from,
    to,
    timeZone: 'Europe/Moscow',
    calendar: DEFAULT_WORK_CALENDAR,
});

/** Строка фикстуры всегда со временем звонка — тип выборки приложения. */
const dated = (row: ReturnType<typeof call>): DatedLiteRow =>
    row as DatedLiteRow;

interface StoredRecord {
    periodKey: string;
    payload: unknown;
}

/** Хранилище снапшотов в памяти: как настоящее, новая запись ключа заменяет прежнюю. */
const makeStore = () => {
    const records: StoredRecord[] = [];
    return {
        records,
        upsert: jest.fn((envelope: { periodKey: string; payload: unknown }) => {
            const record = {
                periodKey: envelope.periodKey,
                payload: envelope.payload,
            };
            const index = records.findIndex(
                item => item.periodKey === record.periodKey,
            );
            if (index >= 0) records[index] = record;
            else records.push(record);
            return Promise.resolve({
                id: String(records.length),
                supersededIds: [],
                written: 1,
            });
        }),
        findByKeys: jest.fn(
            (
                _domain: string,
                _type: string,
                filter: { periodKeys?: string[] },
            ) =>
                Promise.resolve(
                    records.filter(
                        item =>
                            !filter.periodKeys ||
                            filter.periodKeys.includes(item.periodKey),
                    ),
                ),
        ),
    };
};

export const makeJob = () => {
    const store = makeStore();
    const loader = {
        load: jest.fn(
            (
                _domain: string,
                bounds: { from: string; to: string },
                previous: { from: string; to: string },
            ): Promise<OwnerReportSources> =>
                Promise.resolve({
                    period: period(bounds.from, bounds.to),
                    previousPeriod: period(previous.from, previous.to),
                    managerIds: ['7'],
                    rows: [
                        dated(call({ day: `${bounds.from.slice(0, 7)}-03` })),
                    ],
                    previousRows: [],
                    minDurationByType: { default: 60 },
                    telephony: null,
                    crm: null,
                    qualityLink: null,
                    names: {},
                }),
        ),
        periods: jest.fn(),
        names: jest.fn().mockResolvedValue({}),
    };
    const reader = new OwnerReportSnapshotReader(store as never);
    const composer = new OwnerReportMonthlyComposer(reader, loader as never);
    const cache = { setJson: jest.fn().mockResolvedValue(undefined) };
    const ws = { sendToClient: jest.fn() };
    const job = new OwnerReportJobUseCase(
        loader as never,
        composer,
        {
            complete: jest.fn().mockRejectedValue(new Error('нет модели')),
        } as never,
        { resolveLinks: jest.fn().mockResolvedValue(new Map()) } as never,
        { load: jest.fn().mockResolvedValue({ paramsVersion: 'p1' }) } as never,
        store as never,
        reader,
        cache as never,
        ws as never,
    );
    return { job, store, loader, reader, composer, cache, ws };
};

/** Данные джобы предварительного отчёта: ноябрь с 1-го по 5-е. */
export const preliminaryData = (): AiOwnerReportJobData => ({
    domain: DOMAIN,
    kind: 'month',
    periodKey: '2026-11',
    from: '2026-11-01',
    to: '2026-11-05',
    requestKey: PRELIMINARY_KEY,
    preliminary: true,
    socketId: 's1',
});

/** Данные джобы закрытого месячного отчёта. */
export const closedData = (
    periodKey: string,
    from: string,
    to: string,
): AiOwnerReportJobData => ({
    domain: DOMAIN,
    kind: 'month',
    periodKey,
    from,
    to,
    requestKey: buildOwnerReportKey(DOMAIN, 'month', periodKey),
});

/** Общая подготовка: счётчик звонков в ноль, предупреждения и журнал джобы тихие. */
export function prepareJobSpec(): void {
    beforeEach(() => {
        resetCounter();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());
}
