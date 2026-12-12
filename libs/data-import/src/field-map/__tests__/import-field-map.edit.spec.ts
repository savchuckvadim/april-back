import {
    editImportFieldMapSetting,
    serializeImportFieldMap,
} from '../import-field-map.edit';

describe('serializeImportFieldMap', () => {
    it('пустая карта — пустая строка', () => {
        expect(serializeImportFieldMap({})).toBe('');
    });

    it('колонки в порядке реестра', () => {
        expect(
            serializeImportFieldMap({
                competitorRaw: 'UF_CRM_3',
                region: 'UF_CRM_1',
            }),
        ).toBe('{"region":"UF_CRM_1","competitorRaw":"UF_CRM_3"}');
    });
});

describe('editImportFieldMapSetting', () => {
    const raw = '{"region":"UF_CRM_1","segment":"UF_CRM_2"}';

    it('сопоставить: добавляет колонку, имя приводит к верхнему регистру', () => {
        expect(editImportFieldMapSetting(raw, 'amount', ' uf_crm_9 ')).toBe(
            '{"region":"UF_CRM_1","segment":"UF_CRM_2","amount":"UF_CRM_9"}',
        );
    });

    it('пересопоставить: заменяет поле колонки', () => {
        expect(editImportFieldMapSetting(raw, 'region', 'UF_CRM_5')).toBe(
            '{"region":"UF_CRM_5","segment":"UF_CRM_2"}',
        );
    });

    it('null — убирает колонку; последняя — пустая строка', () => {
        expect(editImportFieldMapSetting(raw, 'region', null)).toBe(
            '{"segment":"UF_CRM_2"}',
        );
        expect(
            editImportFieldMapSetting('{"region":"UF_CRM_1"}', 'region', null),
        ).toBe('');
    });

    it('битые записи старого значения отбрасываются, остальное сохраняется', () => {
        expect(
            editImportFieldMapSetting(
                '{"region":"UF_CRM_1","stage":"UF_CRM_7","segment":"TITLE"}',
                'amount',
                'UF_CRM_9',
            ),
        ).toBe('{"region":"UF_CRM_1","amount":"UF_CRM_9"}');
        expect(editImportFieldMapSetting('{oops', 'region', 'UF_CRM_1')).toBe(
            '{"region":"UF_CRM_1"}',
        );
    });
});
