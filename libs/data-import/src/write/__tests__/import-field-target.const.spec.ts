import { parseImportFieldMapSetting } from '../import-field-target.const';

describe('parseImportFieldMapSetting', () => {
    it('пусто — без переопределений и предупреждений', () => {
        expect(parseImportFieldMapSetting('')).toEqual({
            override: {},
            warnings: [],
        });
    });

    it('известные колонки с UF-именами принимаются (регистр приводится)', () => {
        const result = parseImportFieldMapSetting(
            '{"region":"uf_crm_1791463469310","listNameList":"UF_CRM_1612276108655"}',
        );
        expect(result.override).toEqual({
            region: 'UF_CRM_1791463469310',
            listNameList: 'UF_CRM_1612276108655',
        });
        expect(result.warnings).toEqual([]);
    });

    it('битый JSON, чужие ключи и не UF-имена — предупреждения, не падение', () => {
        expect(parseImportFieldMapSetting('{oops').warnings).toHaveLength(1);
        expect(parseImportFieldMapSetting('[1]').warnings).toHaveLength(1);
        const result = parseImportFieldMapSetting(
            '{"stage":"UF_CRM_1","region":"TITLE"}',
        );
        expect(result.override).toEqual({});
        expect(result.warnings).toHaveLength(2);
    });
});
