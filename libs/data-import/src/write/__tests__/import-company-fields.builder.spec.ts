import { buildCompanyFieldValues } from '../import-company-fields.builder';
import { company, fullMap } from './fixtures/write.fixtures';

describe('buildCompanyFieldValues', () => {
    it('конкуренты: ID варианта бренда, нераспознанный — «Другое», комплект и исходный текст строками', () => {
        const { values, warnings } = buildCompanyFieldValues(
            company('a', {
                competitors: [
                    {
                        raw: 'К+ Проф',
                        brand: 'kons_plus',
                        kit: 'Проф',
                        recognized: true,
                    },
                    {
                        raw: 'Неведомое',
                        brand: 'other',
                        kit: null,
                        recognized: false,
                    },
                    {
                        raw: 'Кодекс',
                        brand: 'kodex',
                        kit: null,
                        recognized: true,
                    },
                ],
            }),
            fullMap(),
        );
        expect(values.UF_CONC).toEqual([11, 99]);
        expect(values.UF_KIT).toBe('Проф');
        expect(values.UF_RAW).toBe('К+ Проф; Неведомое; Кодекс');
        expect(warnings).toEqual([]);
    });

    it('нет ни варианта бренда, ни «Другое» — не пишем в список, предупреждение', () => {
        const map = { ...fullMap(), competitorItemIds: {} };
        const { values, warnings } = buildCompanyFieldValues(
            company('a', {
                competitors: [
                    {
                        raw: 'К+',
                        brand: 'kons_plus',
                        kit: null,
                        recognized: true,
                    },
                ],
            }),
            map,
        );
        expect(values.UF_CONC).toBeUndefined();
        expect(warnings[0]).toContain('К+');
    });

    it('название списка: строкой всегда, в список — по варианту (без учёта регистра), нет варианта — только строка', () => {
        const found = buildCompanyFieldValues(
            company('a', { listName: 'salesMax' }),
            fullMap(),
        );
        expect(found.values).toMatchObject({
            UF_LIST: 'salesMax',
            UF_LIST_ENUM: 525,
        });
        const missing = buildCompanyFieldValues(
            company('a', { listName: 'ExportBase 2026' }),
            fullMap(),
        );
        expect(missing.values.UF_LIST).toBe('ExportBase 2026');
        expect(missing.values.UF_LIST_ENUM).toBeUndefined();
        expect(missing.warnings[0]).toContain('только строкой');
    });

    it('поля без сопоставления не пишутся; пустые значения не пишутся', () => {
        const { values } = buildCompanyFieldValues(
            company('a', {
                region: 'Воронеж',
                segment: null,
                amount: 10,
                currency: 'USD',
            }),
            {
                fields: { amount: fullMap().fields.amount },
                competitorItemIds: {},
                contactCompetitorItemIds: {},
                listNameItemIds: {},
            },
        );
        expect(values).toEqual({ UF_AMOUNT: '10|USD' });
    });
});
