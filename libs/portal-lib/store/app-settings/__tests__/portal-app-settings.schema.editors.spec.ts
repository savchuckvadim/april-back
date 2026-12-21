import {
    PORTAL_APP_CODES,
    PORTAL_APP_SETTING_EDITOR,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingDescriptor,
} from '../portal-app-settings.schema';

/**
 * JSON-настройки правятся в админке редактором (`editor`), а не однострочным
 * полем: без признака админка рисует `Input` на 14 em, а сервер не знает,
 * что значение обязано разбираться как JSON.
 */
describe('PORTAL_APP_SETTINGS_SCHEMA: JSON-настройки правятся редактором', () => {
    const all = PORTAL_APP_CODES.flatMap(app =>
        Object.values(
            PORTAL_APP_SETTINGS_SCHEMA[app] as Record<
                string,
                PortalAppSettingDescriptor
            >,
        ),
    );
    const withEditor = all.filter(item => item.editor);

    it('редактор у всех 15 JSON-настроек, у каталога признаков — свой', () => {
        const byCode = Object.fromEntries(
            withEditor.map(item => [item.code, item.editor]),
        );
        expect(byCode).toEqual({
            event_tags: PORTAL_APP_SETTING_EDITOR.eventTags,
            report_view_labels: PORTAL_APP_SETTING_EDITOR.json,
            report_view_tag_columns: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_calendar: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_levels: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_targets: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_absences: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_model_params: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_manager_params: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_definitions: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_events: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_scoring: PORTAL_APP_SETTING_EDITOR.json,
            ai_analytics_hypothesis: PORTAL_APP_SETTING_EDITOR.json,
            data_import_field_map: PORTAL_APP_SETTING_EDITOR.json,
            invoice_pay_link_site_keys: PORTAL_APP_SETTING_EDITOR.json,
        });
    });

    it('значение с редактором — строка с пустым дефолтом («не задано»)', () => {
        for (const item of withEditor) {
            expect({
                code: item.code,
                type: item.type,
                default: item.default,
            }).toEqual({ code: item.code, type: 'string', default: '' });
        }
    });

    it('в названии или описании упомянут JSON — владелец видит формат', () => {
        for (const item of withEditor) {
            expect(`${item.name} ${item.description}`).toMatch(/JSON/);
        }
    });

    it('редактор не смешивается с выбором из справочника и сотрудников', () => {
        for (const item of withEditor) {
            expect({
                code: item.code,
                pick: item.pick,
                isList: item.isList,
            }).toEqual({ code: item.code, pick: undefined, isList: undefined });
        }
    });
});
