import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { buildKpiReportPartialPayload } from '../cache/report-done-payload.util';
import {
    toCachedReportResponse,
    toPartialReportResponse,
} from '../cache/report-cached-response.util';
import type { ReportResultEnvelope } from '../cache/report-result-cache.service';
import { ReportGetRequestDto } from '../dto/kpi-report-request.dto';
import { KpiReportGetResponseDto } from '../dto/kpi-report-response.dto';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';

/*
 * Контракт partial у KPI-отчёта (по образцу дайджеста): промежуточный
 * конверт — не итог (опрос без флага его не получает как ready), с флагом —
 * status partial с признаками предварительности; тело WS partial — тело
 * done плюс статус, dataAsOf и pending.
 */

const NOW = new Date(2026, 11, 23, 12, 0); // 23.12.2026
const REQUEST_KEY = '2026-12-01|2026-12-23|1';
const ROWS = [{ id: 1 }] as unknown as ReportData[];
const PARTIAL: KpiReportPartialResult = {
    report: ROWS,
    dataAsOf: '2026-12-23T06:31:00.000Z',
    pending: ['tasks_overdue'],
};
const PARTIAL_ENVELOPE: ReportResultEnvelope<
    ReportData[],
    KpiReportPartialResult
> = {
    status: 'partial',
    data: PARTIAL,
    generatedAt: '2026-12-23T08:59:58.000Z',
};

describe('контракт partial KPI-отчёта', () => {
    it('промежуточный конверт — не итог: ответ «из кэша» не выдаёт его за ready (П19)', () => {
        expect(
            toCachedReportResponse(
                PARTIAL_ENVELOPE,
                REQUEST_KEY,
                '2026-12-23',
                NOW,
            ),
        ).toBeNull();
    });

    it('с progressive: status partial — строки, когда записан, dataAsOf и pending', () => {
        expect(
            toPartialReportResponse(
                PARTIAL_ENVELOPE,
                REQUEST_KEY,
                '2026-12-23',
                NOW,
            ),
        ).toEqual({
            status: 'partial',
            data: ROWS,
            requestKey: REQUEST_KEY,
            generatedAt: '2026-12-23T08:59:58.000Z',
            closedPeriod: false,
            dataAsOf: '2026-12-23T06:31:00.000Z',
            pending: ['tasks_overdue'],
        });
    });

    it('ready, error и промах — не промежуточный ответ', () => {
        const ready: ReportResultEnvelope<
            ReportData[],
            KpiReportPartialResult
        > = { status: 'ready', data: ROWS, generatedAt: NOW.toISOString() };
        expect(
            toPartialReportResponse(ready, REQUEST_KEY, '2026-12-23', NOW),
        ).toBeNull();
        expect(
            toPartialReportResponse(null, REQUEST_KEY, '2026-12-23', NOW),
        ).toBeNull();
    });

    it('тело WS partial — тело done плюс status, dataAsOf и pending', () => {
        expect(
            buildKpiReportPartialPayload(
                REQUEST_KEY,
                { ...PARTIAL, dataAsOf: null },
                '2026-12-23',
                NOW,
            ),
        ).toEqual({
            requestKey: REQUEST_KEY,
            data: ROWS,
            generatedAt: NOW.toISOString(),
            closedPeriod: false,
            status: 'partial',
            dataAsOf: null,
            pending: ['tasks_overdue'],
        });
    });

    it('DTO ответа: status partial, dataAsOf ISO или null, pending — только известные колонки', async () => {
        const ok = plainToInstance(KpiReportGetResponseDto, {
            status: 'partial',
            dataAsOf: null,
            pending: [
                'result_communication_due',
                'call_due',
                'site_due',
                'presentation_due',
                'tasks_overdue',
            ],
        });
        await expect(validate(ok)).resolves.toEqual([]);

        const bad = plainToInstance(KpiReportGetResponseDto, {
            status: 'partial',
            dataAsOf: 'вчера',
            pending: ['call_done'],
        });
        const errors = await validate(bad);
        expect(errors.map(error => error.property).sort()).toEqual([
            'dataAsOf',
            'pending',
        ]);
    });

    it('DTO запроса: progressive — необязательный логический флаг', async () => {
        const base = {
            domain: 'example.bitrix24.ru',
            filters: {
                dateFrom: '2026-12-01',
                dateTo: '2026-12-23',
                userIds: [],
                departament: [],
                userFieldId: '',
                dateFieldId: '',
                actionFieldId: '',
                currentActions: {},
            },
        };
        const errorsOf = async (extra: Record<string, unknown>) =>
            (
                await validate(
                    plainToInstance(ReportGetRequestDto, {
                        ...base,
                        ...extra,
                    }),
                )
            ).map(error => error.property);

        await expect(errorsOf({})).resolves.toEqual([]);
        await expect(errorsOf({ progressive: true })).resolves.toEqual([]);
        await expect(errorsOf({ progressive: 'да' })).resolves.toEqual([
            'progressive',
        ]);
    });
});
