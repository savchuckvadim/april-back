import { createSupplyReportTemplateDataFixture } from './fixtures/supply-report-dto.fixture';

/**
 * Комментарий контакта в отчёте: текст из карточки Битрикса и «Частота
 * звонков» из формы ОРК. Раньше они склеивались в одну строку без разделителя
 * («…поставкиЧастота звонков: Раз в месяц»).
 */
const frequency = {
    field: { code: 'ork_call_frequency', title: 'Частота звонков' },
    current: { code: 'month', title: 'Раз в месяц' },
};

describe('SupplyReportDataService: комментарий контакта', () => {
    it('комментарий карточки и частота звонков стоят на разных строках', () => {
        const data = createSupplyReportTemplateDataFixture();

        expect(data.contacts[0].contact_comment).toBe(
            'Основной контакт для поставки\nЧастота звонков: Раз в месяц\n\n',
        );
    });

    it('без комментария карточки частота звонков идёт с первой строки', () => {
        const data = createSupplyReportTemplateDataFixture({
            bxContacts: [
                { contact: { NAME: 'Тестов Пётр' }, fields: [frequency] },
            ],
        });

        expect(data.contacts[0].contact_comment).toBe(
            'Частота звонков: Раз в месяц\n\n',
        );
    });

    it('комментарий карточки без частоты звонков остаётся как есть', () => {
        const data = createSupplyReportTemplateDataFixture({
            bxContacts: [
                {
                    contact: {
                        NAME: 'Тестов Пётр',
                        COMMENTS: 'Звонить после 15:00',
                    },
                    fields: [],
                },
            ],
        });

        expect(data.contacts[0].contact_comment).toBe('Звонить после 15:00');
    });
});
