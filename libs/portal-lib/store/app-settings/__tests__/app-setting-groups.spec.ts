import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingDescriptor,
} from '../portal-app-settings.schema';
import {
    listAppSettingGroups,
    PORTAL_APP_SETTING_GROUPS,
    PortalAppSettingGroupCode,
    resolveAppSettingGroup,
} from '../lib/app-setting-groups';
import { APP_SETTING_GROUP_DOCS } from '../lib/app-setting-group-docs';

/**
 * Внутренняя документация категорий — для сотрудников April, не для
 * клиента: у каждой содержательной категории она есть, коды настроек в
 * ней существуют, клиентских оборотов «попросите разработчика» нет.
 */
describe('внутренняя документация категорий настроек', () => {
    const DOC_OPTIONAL: readonly PortalAppSettingGroupCode[] = [
        'portal_product',
        'other',
    ];
    const allCodes = new Set<string>(
        Object.values(EnumPortalAppCode).flatMap(appCode =>
            Object.values(
                PORTAL_APP_SETTINGS_SCHEMA[appCode] as Record<
                    string,
                    PortalAppSettingDescriptor
                >,
            ).map(descriptor => descriptor.code),
        ),
    );

    it('есть у каждой категории, кроме служебных', () => {
        const groups = Object.keys(
            PORTAL_APP_SETTING_GROUPS,
        ) as PortalAppSettingGroupCode[];
        const missing = groups.filter(
            code =>
                !DOC_OPTIONAL.includes(code) && !APP_SETTING_GROUP_DOCS[code],
        );
        expect(missing).toEqual([]);
    });

    /**
     * Префиксы, которые в реестре принадлежат ТОЛЬКО настройкам (поля PBX и
     * стадии так не начинаются): упомянутый в бэктиках код с таким
     * префиксом обязан быть ключом реестра — опечатка в документации
     * отправила бы сотрудника искать несуществующую настройку.
     */
    const SETTING_ONLY_PREFIX =
        /^(lead_intake_|lead_work_|lead_client_|xo_rescue_|tmc_approval_rescue_|tmc_request_watch_|init_deal_rescue_|supply_light_handover_|invoice_pay_link_|reject_revive_|deal_audit_|deal_movement_|duplicate_report_|period_digest_|with_|checklist_|ai_analytics_|bitrix_|visibility_|report_view_|report_plans_|report_day_store_|report_sheet_|report_task_store_|digest_|call_view_|support_monitor_|call_transcription_|data_import_|people_part_|signals_|deal_stages_|deal_check_|acts_refresh_)[a-z0-9_]*[a-z0-9]$/;

    it.each(Object.entries(APP_SETTING_GROUP_DOCS))(
        '%s: упомянутые коды настроек существуют, клиентских оборотов нет',
        (_code, doc) => {
            const text = doc ?? '';
            const mentioned = [...text.matchAll(/`([a-z0-9_]+)`/g)]
                .map(match => match[1] ?? '')
                .filter(token => SETTING_ONLY_PREFIX.test(token));
            const unknown = mentioned.filter(token => !allCodes.has(token));

            expect(unknown).toEqual([]);
            expect(text).not.toMatch(/попросите разработчика/i);
        },
    );

    it('listAppSettingGroups отдаёт документацию вместе с группой', () => {
        const [group] = listAppSettingGroups(
            new Set<PortalAppSettingGroupCode>(['lead_sla']),
        );
        expect(group?.theory).toEqual(APP_SETTING_GROUP_DOCS.lead_sla);
    });
});

/**
 * Категории настроек админки (запрос владельца 13.10.2026: в сотне ключей
 * event-sales не найти нужное). Группа считается правилом по коду — тест
 * держит, что ни один ключ реестра не падает в «Прочее» и каждая ссылка
 * ведёт в раздел карточки портала.
 */

const codesOf = (appCode: EnumPortalAppCode): string[] =>
    Object.values(
        PORTAL_APP_SETTINGS_SCHEMA[appCode] as Record<
            string,
            PortalAppSettingDescriptor
        >,
    ).map(descriptor => descriptor.code);

describe('категории настроек приложений', () => {
    it.each(Object.values(EnumPortalAppCode))(
        'приложение %s: ни один ключ не попал в «Прочее»',
        appCode => {
            const other = codesOf(appCode).filter(
                code => resolveAppSettingGroup(appCode, code) === 'other',
            );
            expect(other).toEqual([]);
        },
    );

    it('принадлежность сотрудников — своя группа со ссылкой на раздел «Сотрудники»', () => {
        const schema = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.portal];
        for (const descriptor of [
            schema.peoplePartOpUserIds,
            schema.peoplePartOsUserIds,
            schema.peoplePartTmcUserIds,
        ]) {
            expect(
                resolveAppSettingGroup(
                    EnumPortalAppCode.portal,
                    descriptor.code,
                ),
            ).toBe('people_parts');
            expect(descriptor.pick).toBe('bitrix-users');
            expect(descriptor.default).toBe('');
            expect(APP_SETTING_GROUP_DOCS.people_parts).toContain(
                descriptor.code,
            );
        }
        const group = PORTAL_APP_SETTING_GROUPS.people_parts;
        expect(group.title).toBe('Сотрудники: принадлежность');
        expect(group.links.map(item => item.href)).toEqual([
            '/portal/{portalId}/people',
        ]);
        // Текст группы — для людей: без кодов настроек.
        expect(group.description).not.toMatch(/[a-z]+_[a-z_]+/);
    });

    it('дайджест kpi-sales — своя группа, а не «Прочее»', () => {
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.kpiSales,
                'digest_tasks_enabled',
            ),
        ).toBe('kpi_digest');
        // Префикс digest_ — только у дайджеста: ai_analytics_digest_* остаются в AI.
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.kpiSales,
                'ai_analytics_digest_enabled',
            ),
        ).toBe('ai_analytics_main');
    });

    it('Google-таблица kpi-sales — своя группа сразу после хранилища, с документацией', () => {
        const codes = [
            'report_sheet_enabled',
            'report_sheet_spreadsheet',
            'report_sheet_tab',
            'report_sheet_today_hourly',
            'report_sheet_backfill_days',
        ];
        for (const code of codes) {
            expect(
                resolveAppSettingGroup(EnumPortalAppCode.kpiSales, code),
            ).toBe('kpi_sheet');
            expect(APP_SETTING_GROUP_DOCS.kpi_sheet).toContain(code);
        }
        const order = Object.keys(PORTAL_APP_SETTING_GROUPS);
        expect(order.indexOf('kpi_sheet')).toBe(
            order.indexOf('kpi_day_store') + 1,
        );
    });

    it('задачи в базе kpi-sales — своя группа сразу после Google-таблицы, с документацией', () => {
        for (const code of [
            'report_task_store_mode',
            'report_task_store_refresh_interval_min',
        ]) {
            expect(
                resolveAppSettingGroup(EnumPortalAppCode.kpiSales, code),
            ).toBe('kpi_task_store');
            expect(APP_SETTING_GROUP_DOCS.kpi_task_store).toContain(code);
        }
        // Хранилище показателей по дням (report_day_store_*) — отдельно.
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.kpiSales,
                'report_day_store_mode',
            ),
        ).toBe('kpi_day_store');
        const order = Object.keys(PORTAL_APP_SETTING_GROUPS);
        expect(order.indexOf('kpi_task_store')).toBe(
            order.indexOf('kpi_sheet') + 1,
        );
        // Текст группы — для людей: без кодов настроек и таблиц.
        expect(
            PORTAL_APP_SETTING_GROUPS.kpi_task_store.description,
        ).not.toMatch(/[a-z]+_[a-z_]+/);
    });

    it('планы по дням kpi-sales — своя группа рядом с видом отчёта', () => {
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.kpiSales,
                'report_plans_by_day',
            ),
        ).toBe('kpi_plans');
        expect(APP_SETTING_GROUP_DOCS.kpi_plans).toContain(
            'report_plans_by_day',
        );
    });

    it('ключи раскладываются по смыслу', () => {
        const app = EnumPortalAppCode.eventSales;
        expect(resolveAppSettingGroup(app, 'xo_rescue_enabled')).toBe(
            'xo_rescue',
        );
        expect(
            resolveAppSettingGroup(app, 'reject_revive_resend_after_minutes'),
        ).toBe('xo_rescue');
        expect(resolveAppSettingGroup(app, 'reject_revive_enabled')).toBe(
            'reject_revive',
        );
        expect(resolveAppSettingGroup(app, 'lead_intake_sla_minutes')).toBe(
            'lead_sla',
        );
        expect(
            resolveAppSettingGroup(app, 'lead_intake_sla_repeat_multiplier'),
        ).toBe('lead_sla');
        expect(
            resolveAppSettingGroup(app, 'lead_intake_repeat_join_mode'),
        ).toBe('lead_repeat');
        expect(resolveAppSettingGroup(app, 'with_ai')).toBe('calls_features');
        // Признаки событий и обязательный тип клиента — своя категория.
        expect(resolveAppSettingGroup(app, 'event_tags')).toBe(
            'calls_event_signs',
        );
        expect(resolveAppSettingGroup(app, 'require_client_type')).toBe(
            'calls_event_signs',
        );
        expect(resolveAppSettingGroup(app, 'require_sale_source')).toBe(
            'calls_event_signs',
        );
        expect(resolveAppSettingGroup(app, 'taken_to_work_pause_days')).toBe(
            'calls_event_signs',
        );
        expect(resolveAppSettingGroup(app, 'kpi_history_signs_enabled')).toBe(
            'calls_event_signs',
        );
        // Название основной — своя категория, не «Запуск ХО»: его создают
        // и отчёт «Звонков», и «Лид → работа».
        expect(resolveAppSettingGroup(app, 'base_deal_title_assign')).toBe(
            'base_deal',
        );
        expect(resolveAppSettingGroup(app, 'xo_start_base_deal_title')).toBe(
            'xo_start',
        );
        // Спутники «Пост-отказной даты» живут рядом с ней.
        expect(resolveAppSettingGroup(app, 'post_fail_assign_user_id')).toBe(
            'calls_features',
        );
        expect(resolveAppSettingGroup(app, 'checklist_pay_enabled')).toBe(
            'calls_checklists',
        );
        expect(resolveAppSettingGroup(app, 'deal_audit_dry_run')).toBe(
            'deal_audit',
        );
        expect(
            resolveAppSettingGroup(app, 'call_transcription_chunk_minutes'),
        ).toBe('call_analysis');
        expect(resolveAppSettingGroup(app, 'deal_movement_enabled')).toBe(
            'deal_movement',
        );
        expect(resolveAppSettingGroup(app, 'deal_movement_max_deals')).toBe(
            'deal_movement',
        );
        expect(resolveAppSettingGroup(app, 'deal_movement_write_notes')).toBe(
            'deal_movement',
        );
        expect(resolveAppSettingGroup(app, 'deal_movement_note_kind')).toBe(
            'deal_movement',
        );
        expect(resolveAppSettingGroup(app, 'period_digest_enabled')).toBe(
            'period_digest',
        );
        expect(resolveAppSettingGroup(app, 'period_digest_shift_share')).toBe(
            'period_digest',
        );
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.portal,
                'support_monitor_line_id',
            ),
        ).toBe('support_monitor');
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.portal,
                'entities_installed_manually',
            ),
        ).toBe('portal_app');
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.kpiSales,
                'ai_analytics_levels',
            ),
        ).toBe('ai_analytics_people');
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.kpiSales,
                'ai_analytics_enabled',
            ),
        ).toBe('ai_analytics_main');
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.kpiSales,
                'visibility_employee_default',
            ),
        ).toBe('kpi_sales_visibility');
        // Подстраховка поставки — своя категория конструктора.
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.konstructor,
                'init_deal_rescue_enabled',
            ),
        ).toBe('init_deal_rescue');
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.konstructor,
                'zakupki_enabled',
            ),
        ).toBe('konstructor_features');
        for (const code of [
            'alert_level_filling_sales',
            'alert_level_filling_service',
            'alert_level_lt_sales',
            'alert_level_lt_service',
        ]) {
            expect(
                resolveAppSettingGroup(EnumPortalAppCode.konstructor, code),
            ).toBe('konstructor_alerts');
        }
        expect(
            resolveAppSettingGroup(
                EnumPortalAppCode.konstructor,
                'supply_light_handover_enabled',
            ),
        ).toBe('supply_handover');
        for (const code of [
            'supply_report_company_fields',
            'supply_report_fields_hidden',
            'supply_report_fields_required',
            'supply_report_required_mode',
        ]) {
            expect(
                resolveAppSettingGroup(EnumPortalAppCode.konstructor, code),
            ).toBe('supply_report');
        }
        // Вид отчёта — своя категория, а не «Прочее».
        for (const code of [
            'report_view_tabs_hidden',
            'report_view_charts_enabled',
            'report_view_badges_main',
            'report_view_labels',
            'report_view_plans_events',
            'report_view_plans_merged',
            'report_view_plans_callings',
            'report_view_airtime_merged',
            'report_view_plan_columns_hidden',
            'report_view_due_enabled',
            'report_view_decision_calls',
            'report_view_tag_columns',
            'report_view_client_type_split',
            'report_view_tasks_overdue',
            'report_view_taken_to_work',
            'report_view_taken_to_work_commerce_types',
            'report_view_sent_to_decision',
            'report_view_table_groups',
            'report_view_quick_periods',
            'report_view_table_header',
            'report_view_columns',
            'report_view_columns_for_all_at',
            'report_view_updated_by',
            'report_view_updated_at',
        ]) {
            expect(
                resolveAppSettingGroup(EnumPortalAppCode.kpiSales, code),
            ).toBe('kpi_report_view');
        }
        // Вид разбора звонка — своя категория рядом с видом отчёта.
        for (const code of [
            'call_view_mode',
            'call_view_hide_scores',
            'call_view_hide_base',
            'call_view_hide_checklists',
            'call_view_recommendations',
            'call_view_summary_number',
        ]) {
            expect(
                resolveAppSettingGroup(EnumPortalAppCode.kpiSales, code),
            ).toBe('kpi_call_view');
        }
    });

    it('отдел сервиса: сигналы отдельно от расписаний по сделкам', () => {
        const app = EnumPortalAppCode.eventService;
        for (const code of [
            'signals_enabled',
            'signals_dry_run',
            'signals_task_group_ids',
            'signals_lookback_hours',
        ]) {
            expect(resolveAppSettingGroup(app, code)).toBe('service_signals');
            expect(APP_SETTING_GROUP_DOCS.service_signals).toContain(code);
        }
        for (const code of [
            'deal_stages_enabled',
            'deal_check_enabled',
            'deal_check_report_user_ids',
            'acts_refresh_enabled',
        ]) {
            expect(resolveAppSettingGroup(app, code)).toBe(
                'service_deal_schedules',
            );
            expect(APP_SETTING_GROUP_DOCS.service_deal_schedules).toContain(
                code,
            );
        }
        // Тексты групп — для людей: без кодов настроек.
        for (const group of [
            PORTAL_APP_SETTING_GROUPS.service_signals,
            PORTAL_APP_SETTING_GROUPS.service_deal_schedules,
        ]) {
            expect(group.description).not.toMatch(/[a-z]+_[a-z_]+/);
        }
    });

    it('группы отдаются в порядке справочника и только использованные', () => {
        const used = new Set<PortalAppSettingGroupCode>([
            'deal_audit',
            'lead_sla',
        ]);
        expect(listAppSettingGroups(used).map(group => group.code)).toEqual([
            'lead_sla',
            'deal_audit',
        ]);
    });

    it('движение сделок — первой категорией event-sales и с пометкой, видной без раскрытия', () => {
        const used = new Set<PortalAppSettingGroupCode>([
            'lead_sla',
            'deal_audit',
            'deal_movement',
        ]);
        const groups = listAppSettingGroups(used);
        expect(groups.map(group => group.code)).toEqual([
            'deal_movement',
            'lead_sla',
            'deal_audit',
        ]);
        expect(groups[0]?.highlight?.label).toBe('Новое');
        expect(groups[0]?.highlight?.note).toContain(
            'в сделки ничего не пишется',
        );
        // У остальных категорий пометки нет.
        expect(groups[1]?.highlight).toBeUndefined();
    });

    it('ссылки ведут в разделы карточки портала или на глобальные страницы админки', () => {
        for (const group of Object.values(PORTAL_APP_SETTING_GROUPS)) {
            for (const item of group.links) {
                // С плейсхолдером — только карточка портала; без него —
                // абсолютный путь админки (resolveSettingsLink фронта
                // оставляет его как есть).
                if (item.href.includes('{portalId}')) {
                    expect(item.href.startsWith('/portal/{portalId}/')).toBe(
                        true,
                    );
                } else {
                    expect(item.href.startsWith('/')).toBe(true);
                }
                expect(item.title.length).toBeGreaterThan(0);
            }
        }
    });

    it('AI-категории ссылаются на путеводитель, настройки AI портала и страницы AI-аналитики', () => {
        const hrefs = (
            code:
                | 'ai_analytics_main'
                | 'ai_analytics_people'
                | 'ai_analytics_model',
        ) => PORTAL_APP_SETTING_GROUPS[code].links.map(item => item.href);
        expect(hrefs('ai_analytics_main')).toEqual(
            expect.arrayContaining([
                '/ai-analytics/guide#enable-and-push',
                '/portal/{portalId}/ai-settings',
                '/ai-analytics/model',
            ]),
        );
        expect(hrefs('ai_analytics_people')).toContain(
            '/ai-analytics/guide#people-and-targets',
        );
        expect(hrefs('ai_analytics_model')).toEqual(
            expect.arrayContaining([
                '/ai-analytics/guide#model-and-data',
                '/portal/{portalId}/ai-settings?tab=knowledge',
            ]),
        );
    });
});
