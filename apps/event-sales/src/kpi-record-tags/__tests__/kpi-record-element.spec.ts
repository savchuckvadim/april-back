import type { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    buildRecordFields,
    pairCodeOf,
    readRecordFacts,
    recordTagsKey,
    type KpiRecordPortal,
} from '../lib/kpi-record-element';

/**
 * Строка списка целиком: `lists.element.update` стирает непереданное,
 * поэтому назад уезжают NAME и ВСЕ PROPERTY_*; пара KPI ↔ история — по
 * коду элемента.
 */
const LIST: IPBXList = {
    group: 'sales',
    type: 'kpi',
    bitrixId: 21,
    title: 'ОП KPI',
    name: 'KPI',
};

const field = (
    code: string,
    camel: string,
    items: { code: string; bitrixId: number }[] = [],
) => ({
    code: `sales_kpi_${code}`,
    bitrixId: camel.replace('PROPERTY_', ''),
    bitrixCamelId: camel,
    items,
});

const FIELDS: Record<string, ReturnType<typeof field>> = {
    event_type: field('event_type', 'PROPERTY_90', [
        { code: 'ev_success', bitrixId: 501 },
        { code: 'sales_kpi_call', bitrixId: 502 },
    ]),
    event_action: field('event_action', 'PROPERTY_91', [
        { code: 'done', bitrixId: 601 },
    ]),
    responsible: field('responsible', 'PROPERTY_50'),
    event_date: field('event_date', 'PROPERTY_10'),
    crm: field('crm', 'PROPERTY_70'),
    tags: field('tags', 'PROPERTY_180'),
};

const portal: KpiRecordPortal = {
    // Поле слепка в тесте — только то, что читает разбор.
    getIdByCodeFieldList: (_list, code) => FIELDS[code] as never,
};

const ELEMENT = {
    ID: '812300',
    CODE: 'final_sale_700_50_10',
    NAME: 'Продажа: ООО «Ромашка» & Партнёры',
    DATE_CREATE: '18.12.2026 12:00:05',
    PROPERTY_90: { '1001': '501' },
    PROPERTY_91: { '1002': '601' },
    PROPERTY_50: { '1003': '10' },
    PROPERTY_10: { '1004': '18.12.2026 12:00:01' },
    PROPERTY_70: { '1005': 'CO_700', '1006': 'D_50' },
    PROPERTY_180: { '1007': 'vip', '1008': 'taken_to_work' },
    PROPERTY_200: 'комментарий + перенос\nстроки',
};

describe('readRecordFacts', () => {
    it('тип и действие — коды пунктов без префикса; привязки и признаки — массивами', () => {
        expect(readRecordFacts(portal, LIST, ELEMENT)).toEqual({
            elementId: 812300,
            code: 'final_sale_700_50_10',
            eventType: 'ev_success',
            eventAction: 'done',
            responsibleId: 10,
            eventDate: '18.12.2026 12:00:01',
            crm: ['CO_700', 'D_50'],
            tags: ['vip', 'taken_to_work'],
            createdAt: '18.12.2026 12:00:05',
        });
    });

    it('код пункта с префиксом списка снимается', () => {
        expect(
            readRecordFacts(portal, LIST, { ...ELEMENT, PROPERTY_90: '502' })
                .eventType,
        ).toBe('call');
    });

    it('поле признаков: ключ записи — bitrixCamelId', () => {
        expect(recordTagsKey(portal, LIST)).toBe('PROPERTY_180');
    });
});

describe('buildRecordFields', () => {
    it('NAME и ВСЕ свойства назад как есть, форма {id: v} → массив, новые признаки', () => {
        expect(
            buildRecordFields(ELEMENT, 'PROPERTY_180', ['law_forum', 'vip']),
        ).toEqual({
            NAME: 'Продажа: ООО «Ромашка» & Партнёры',
            PROPERTY_90: ['501'],
            PROPERTY_91: ['601'],
            PROPERTY_50: ['10'],
            PROPERTY_10: ['18.12.2026 12:00:01'],
            PROPERTY_70: ['CO_700', 'D_50'],
            PROPERTY_180: ['law_forum', 'vip'],
            PROPERTY_200: ['комментарий + перенос\nстроки'],
        });
    });

    it('пустые признаки — ключ не передаётся (Битрикс очистит поле)', () => {
        const fields = buildRecordFields(ELEMENT, 'PROPERTY_180', []);
        expect(fields).not.toHaveProperty('PROPERTY_180');
        expect(fields).toHaveProperty('PROPERTY_70');
    });

    it('служебные поля (ID, CODE, DATE_CREATE) не уезжают', () => {
        const fields = buildRecordFields(ELEMENT, 'PROPERTY_180', ['vip']);
        expect(fields).not.toHaveProperty('ID');
        expect(fields).not.toHaveProperty('CODE');
        expect(fields).not.toHaveProperty('DATE_CREATE');
    });
});

describe('pairCodeOf', () => {
    it('history_X ↔ kpi_X', () => {
        expect(pairCodeOf('history_431_lx1_ab12', 'kpi')).toBe(
            'kpi_431_lx1_ab12',
        );
        expect(pairCodeOf('kpi_431_lx1_ab12', 'history')).toBe(
            'history_431_lx1_ab12',
        );
    });

    it('финал — тот же код в обоих списках', () => {
        expect(pairCodeOf('final_sale_700_50_10', 'kpi')).toBe(
            'final_sale_700_50_10',
        );
    });

    it('другой формат (старые строки, документы) — пары по коду нет', () => {
        expect(pairCodeOf('700_50_done', 'history')).toBeNull();
        expect(pairCodeOf('kpi_431_x', 'kpi')).toBeNull();
        expect(pairCodeOf(null, 'kpi')).toBeNull();
    });
});
