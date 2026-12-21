import { ServiceUnavailableException } from '@nestjs/common';
import type { BitrixService } from '@/modules/bitrix';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { KpiRecordReader } from '../services/kpi-record.reader';

/**
 * Читатель записи для «Изменить признаки»: пара KPI ↔ история по коду,
 * копии уникальных — выборкой по привязке и местному дню. «Строки нет» —
 * только пустой ответ; ошибка Битрикса — «не прочитали».
 */
const LISTS = {
    sales_kpi: { group: 'sales', type: 'kpi', bitrixId: 21 },
    sales_history: { group: 'sales', type: 'history', bitrixId: 22 },
} as const;

const field = (code: string, camel: string, items: object[] = []) => ({
    code,
    bitrixId: camel.replace('PROPERTY_', ''),
    bitrixCamelId: camel,
    items,
});

const FIELDS: Record<string, ReturnType<typeof field>> = {
    event_type: field('event_type', 'PROPERTY_90', [
        { code: 'presentation', bitrixId: 503 },
        { code: 'presentation_uniq', bitrixId: 504 },
        { code: 'call', bitrixId: 502 },
    ]),
    event_action: field('event_action', 'PROPERTY_91', [
        { code: 'done', bitrixId: 601 },
    ]),
    event_date: field('event_date', 'PROPERTY_10'),
    crm: field('crm', 'PROPERTY_70'),
    tags: field('tags', 'PROPERTY_180'),
};

const portal = {
    getListByCode: (code: keyof typeof LISTS) => LISTS[code],
    getIdByCodeFieldList: (_list: unknown, code: string) => FIELDS[code],
} as unknown as PortalModel;

const row = (
    id: number,
    code: string,
    type = '503',
    date = '22.12.2026 07:30:00',
) => ({
    ID: String(id),
    CODE: code,
    PROPERTY_90: { a: type },
    PROPERTY_91: { b: '601' },
    PROPERTY_10: { c: date },
    PROPERTY_70: { d: 'CO_700' },
});

const makeReader = (get: jest.Mock) =>
    new KpiRecordReader(
        { listItem: { get } } as unknown as BitrixService,
        portal,
    );

describe('KpiRecordReader', () => {
    it('строка истории → пара KPI по коду и копии уникальных того же дня', async () => {
        const kpi = row(900, 'kpi_700_x');
        const copy = row(902, '700_50_done', '504');
        const otherDay = row(903, '700_50_plan', '504', '21.12.2026 07:30:00');
        const notCopy = row(904, 'kpi_700_y', '502');
        const get = jest.fn((query: Record<string, unknown>) => {
            if (query.ELEMENT_CODE === 'kpi_700_x') {
                return Promise.resolve({ result: [kpi] });
            }
            const filter = query.filter as Record<string, unknown>;
            if ('=PROPERTY_70' in filter) {
                return Promise.resolve({
                    result: [kpi, copy, otherDay, notCopy],
                });
            }
            return Promise.resolve({
                result: [row(901, 'history_700_x')],
            });
        });

        const set = await makeReader(get).resolve('history', 901);

        expect(set?.kpi?.facts.elementId).toBe(900);
        expect(set?.history?.facts.elementId).toBe(901);
        expect(set?.uniq.map(item => item.facts.elementId)).toEqual([902]);
        expect(set?.readFailures).toEqual([]);
    });

    it('окно копий — по МЕСТНОМУ дню записи: раннее утро не уезжает во вчера (UTC)', async () => {
        const get = jest.fn((query: Record<string, unknown>) =>
            Promise.resolve({
                result:
                    query.ELEMENT_CODE === undefined &&
                    !('=PROPERTY_70' in (query.filter as object))
                        ? [row(900, 'kpi_700_x')]
                        : [],
            }),
        );

        await makeReader(get).resolve('kpi', 900);

        const uniqQuery = (get.mock.calls as [Record<string, unknown>][])
            .map(([query]) => query.filter as Record<string, unknown>)
            .find(filter => filter && '=PROPERTY_70' in filter);
        expect(uniqQuery).toEqual({
            '=PROPERTY_70': 'CO_700',
            '>PROPERTY_10': '2026-12-21',
            '<PROPERTY_10': '2026-12-23',
        });
    });

    it('пустой ответ — строки нет (null), сбой чтения самой строки — 503', async () => {
        const empty = jest.fn().mockResolvedValue({ result: [] });
        expect(await makeReader(empty).resolve('history', 901)).toBeNull();

        const failing = jest.fn().mockRejectedValue(new Error('503'));
        await expect(
            makeReader(failing).resolve('history', 901),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('сбой пары истории и копий — в readFailures, а не «нет строки»', async () => {
        const kpi = row(900, 'kpi_700_x');
        const get = jest.fn((query: Record<string, unknown>) => {
            if (query.ELEMENT_CODE === 'history_700_x') {
                return Promise.reject(new Error('Gateway Timeout'));
            }
            if ('=PROPERTY_70' in ((query.filter as object) ?? {})) {
                return Promise.reject(new Error('QUERY_LIMIT_EXCEEDED'));
            }
            return Promise.resolve({ result: [kpi] });
        });

        const set = await makeReader(get).resolve('kpi', 900);

        expect(set?.history).toBeNull();
        expect(set?.uniq).toEqual([]);
        expect(set?.readFailures).toEqual([
            { list: 'history', elementId: null, error: 'Gateway Timeout' },
            {
                list: 'kpi',
                elementId: null,
                error: 'копии уникальных презентаций: QUERY_LIMIT_EXCEEDED',
            },
        ]);
    });

    it('KPI-пары нет (Битрикс на ELEMENT_CODE: «not found») — kpi null, не сбой', async () => {
        const get = jest.fn((query: Record<string, unknown>) =>
            query.ELEMENT_CODE === 'kpi_700_x'
                ? Promise.reject(new Error('Element not found'))
                : Promise.resolve({
                      result: [row(901, 'history_700_x', '502')],
                  }),
        );

        const set = await makeReader(get).resolve('history', 901);

        expect(set?.kpi).toBeNull();
        expect(set?.readFailures).toEqual([]);
    });

    it('пары истории нет («not found») — история null без отметки о сбое', async () => {
        const get = jest.fn((query: Record<string, unknown>) =>
            query.ELEMENT_CODE === 'history_700_x'
                ? Promise.reject(new Error('Element not found'))
                : Promise.resolve({ result: [row(900, 'kpi_700_x', '502')] }),
        );

        const set = await makeReader(get).resolve('kpi', 900);

        expect(set?.history).toBeNull();
        expect(set?.readFailures).toEqual([]);
    });

    it('другая ошибка пары KPI — сбой (503), а не «нет пары»', async () => {
        const get = jest.fn((query: Record<string, unknown>) =>
            query.ELEMENT_CODE === 'kpi_700_x'
                ? Promise.reject(new Error('QUERY_LIMIT_EXCEEDED'))
                : Promise.resolve({
                      result: [row(901, 'history_700_x', '502')],
                  }),
        );

        await expect(
            makeReader(get).resolve('history', 901),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('повторное чтение: есть, удалена (пусто), сбой — три разных ответа', async () => {
        const kpi = row(900, 'kpi_700_x', '502');
        const get = jest
            .fn()
            // чтение записи, поиск пары истории (кода нет — пусто)
            .mockResolvedValueOnce({ result: [kpi] })
            .mockResolvedValueOnce({ result: [kpi] })
            // повторные чтения: есть, удалена, сбой
            .mockResolvedValueOnce({ result: [kpi] })
            .mockResolvedValueOnce({ result: [] })
            .mockRejectedValueOnce(new Error('timeout'));
        const reader = makeReader(get);
        const set = await reader.resolve('kpi', 900);
        if (!set) throw new Error('запись не прочитана');
        const target = set.target;

        expect((await reader.reread(target)).row?.facts.elementId).toBe(900);
        expect(await reader.reread(target)).toEqual({ row: null, error: null });
        expect(await reader.reread(target)).toEqual({
            row: null,
            error: 'timeout',
        });
    });
});
