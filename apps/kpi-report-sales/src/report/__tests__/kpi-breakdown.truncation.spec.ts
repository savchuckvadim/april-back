import { Logger } from '@nestjs/common';
import type { IBitrixBatchResponseResult } from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { Filter } from '../../shared/dto/kpi.dto';
import type { ReportBreakdownColumn } from '../lib/report-breakdown.util';
import { KpiBreakdownCalculator } from '../use-cases/kpi-breakdown.calculator';

/** Батч: первая страница источника — с заданным total, хвосты — пусто. */
function createApi(totalOf: (key: string) => number) {
    let pending: string[] = [];
    return {
        addCmdBatch: jest.fn((key: string) => {
            pending.push(key);
        }),
        callBatchWithConcurrency: jest.fn(() => {
            const keys = pending;
            pending = [];
            const result: Record<string, unknown> = {};
            const totals: Record<string, number> = {};
            for (const key of keys) {
                result[key] = [];
                totals[key] = key.includes('__') ? 0 : totalOf(key);
            }
            return Promise.resolve([
                {
                    result,
                    result_total: totals,
                    result_error: [],
                    result_next: [],
                } as unknown as IBitrixBatchResponseResult,
            ]);
        }),
    };
}

const action = (innerCode: string): Filter =>
    ({ innerCode, code: innerCode, order: 1, name: innerCode }) as Filter;

const column = (innerCode: string, source: string): ReportBreakdownColumn => ({
    innerCode: innerCode as ReportBreakdownColumn['innerCode'],
    name: innerCode,
    template: action(source),
    sourceInnerCodes: [source as ReportBreakdownColumn['innerCode']],
    tag: null,
    bucket: 'state',
    commerceMerged: false,
});

const USERS = [{ ID: '1', NAME: 'Иван', LAST_NAME: 'Иванов' }] as BXUserDto[];

describe('KpiBreakdownCalculator: неполные ячейки', () => {
    it('источник больше предохранителя — его подколонки в неполных ячейках, остальные нет', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const api = createApi(key => (key.endsWith('call_done') ? 6_000 : 3));
        const truncated = new Set<string>();
        await new KpiBreakdownCalculator(
            api as never,
            new Logger('test'),
        ).compute({
            domain: 'example.bitrix24.ru',
            departament: USERS,
            listId: '55',
            columns: [
                column('call_done__ct__state', 'call_done'),
                column('presentation_done__ct__state', 'presentation_done'),
            ],
            reported: [action('call_done'), action('presentation_done')],
            fields: {},
            filterOf: () => ({}),
            truncated,
        });
        expect([...truncated]).toEqual(['1:call_done__ct__state']);
        warn.mockRestore();
    });
});
