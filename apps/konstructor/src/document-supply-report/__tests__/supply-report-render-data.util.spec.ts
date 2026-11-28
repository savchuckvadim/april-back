import { buildSupplyReportRenderData } from '../lib/supply-report-render-data.util';
import { createSupplyReportTemplateDataFixture } from './fixtures/supply-report-dto.fixture';

const WITH_RQ = 'april-garant.bitrix24.ru';
const WITHOUT_RQ = 'gsr.bitrix24.ru';

describe('buildSupplyReportRenderData', () => {
    const data = createSupplyReportTemplateDataFixture();

    it('значения сделки и формы приходят без перевода строки на конце', () => {
        const raw = data.dealItems.manager_op;
        expect(raw.endsWith('\n')).toBe(true);

        const render = buildSupplyReportRenderData(data, WITH_RQ);

        expect(render.manager_op).toBe('Соколов Дмитрий');
        expect(render.sale_date).toBe('2 ноября 2026 г.');
        expect(render.contract_number).toBe('15 от 02.11.2026');
    });

    it('хвостовые переводы строк срезаны и внутри контактов', () => {
        const render = buildSupplyReportRenderData(data, WITH_RQ);
        const [first] = render.contacts as Array<Record<string, string>>;

        expect(first.contact_phone).toBe('+7 900 000-00-01\n+7 863 000-00-02');
        expect(first.contact_status.endsWith('\n')).toBe(false);
        expect(first.contact_comment.endsWith('\n')).toBe(false);
    });

    it('адрес без запятой на конце', () => {
        expect(data.client_company_primary_address).toMatch(/,\s*$/);

        const render = buildSupplyReportRenderData(data, WITH_RQ);

        expect(render.client_company_primary_address).toBe(
            'Фактический адрес: 344000, Ростов-на-Дону, пр. Образцовый, 5',
        );
    });

    it('внутренние переводы строк остаются', () => {
        const render = buildSupplyReportRenderData(data, WITH_RQ);

        expect(String(render.complect_fields_left)).toContain('\n');
        expect(String(render.client_rq)).toContain('\n');
    });

    it('пробел перед телефоном контактного лица сохраняется', () => {
        const render = buildSupplyReportRenderData(data, WITH_RQ);

        expect(render.garant_client_assigned_phone).toBe(' +7 900 000-00-01');
    });

    it('блок реквизитов клиента есть только у порталов из списка', () => {
        const withRq = buildSupplyReportRenderData(data, WITH_RQ);
        const withoutRq = buildSupplyReportRenderData(data, WITHOUT_RQ);

        expect(withRq.client_rq_block).toHaveLength(1);
        expect(withRq.client_rq).not.toBe('');
        expect(withoutRq.client_rq_block).toEqual([]);
        expect(withoutRq.client_rq).toBe('');
    });

    it('числа не трогаются', () => {
        const render = buildSupplyReportRenderData(data, WITH_RQ);

        expect(render.prepayment_quantity).toBe(1);
        expect(typeof render.total_sum).toBe('number');
    });

    it('исходные данные не меняются', () => {
        const before = JSON.stringify(data);

        buildSupplyReportRenderData(data, WITH_RQ);

        expect(JSON.stringify(data)).toBe(before);
    });
});
