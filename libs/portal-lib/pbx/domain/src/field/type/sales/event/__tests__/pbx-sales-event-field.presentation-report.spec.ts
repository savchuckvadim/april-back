import {
    findPbxSalesEventField,
    PBX_SALES_EVENT_FIELD_CODES,
    PBX_SALES_EVENT_FIELDS,
} from '../pbx-sales-event-field.type';

/**
 * «Отчёт о презентации» из восьми пунктов (02.12.2026): два новых поля
 * реестра. Реестр — зеркало листа calling_fields Excel-шаблона: сущности,
 * тип и коды Битрикса здесь обязаны совпасть со строками шаблона.
 */
describe('PBX_SALES_EVENT_FIELDS — новые пункты отчёта о презентации', () => {
    it.each([
        ['op_pres_interlocutor_post', 'OP_PRES_INTERLOCUTOR_POST', 729],
        ['op_pres_company_plan', 'OP_PRES_COMPANY_PLAN', 730],
    ] as const)(
        '%s — текст на лиде и сделке, без компании',
        (code, bitrixCode, order) => {
            const field = findPbxSalesEventField(code);

            expect(field).toMatchObject({
                appType: 'pres',
                type: 'string',
                lead: bitrixCode,
                deal: bitrixCode,
                // Ответ относится к конкретной презентации — как у соседей
                // op_xvost_*: на компании он значил бы «последний ответ по
                // любой из сделок».
                company: '',
                isMultiple: false,
                order,
            });
            expect(PBX_SALES_EVENT_FIELD_CODES[code]).toBe(code);
        },
    );

    it('прежние поля «Хвоста» и «5К» на месте: установщики только добавляют', () => {
        const codes = new Set<string>(
            PBX_SALES_EVENT_FIELDS.map(field => field.code),
        );
        for (const code of [
            'op_5k_client',
            'op_5k_company',
            'op_5k_colleagues',
            'op_5k_competitor',
            'op_5k_criteria',
            'op_xvost_desire',
            'op_xvost_offered',
            'op_xvost_price_reaction',
            'op_xvost_decision_process',
            'op_xvost_decision_way',
            'op_presentation_xvost',
            'op_presentation_5k',
        ]) {
            expect(codes.has(code)).toBe(true);
        }
    });

    it('UF-коды Битрикса новых полей уникальны во всём реестре', () => {
        const leadCodes = PBX_SALES_EVENT_FIELDS.map(field =>
            String(field.lead),
        );
        expect(
            leadCodes.filter(code => code === 'OP_PRES_INTERLOCUTOR_POST'),
        ).toHaveLength(1);
        expect(
            leadCodes.filter(code => code === 'OP_PRES_COMPANY_PLAN'),
        ).toHaveLength(1);
    });
});
