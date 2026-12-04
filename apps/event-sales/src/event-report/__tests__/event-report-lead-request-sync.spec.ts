import { EventReportLeadRequestSyncService } from '../services/lead/event-report-lead-request-sync.service';
import { EventReportEntityFieldsModel } from '../services/entity/event-report-entity-fields.model';
import { EEventReportEntityType } from '../services/init/event-report-init.types';
import {
    normalizePresentationSurvey,
    type RawPresentationSurveyValues,
} from '../../shared/presentation-survey';

/**
 * Синк заявки на финалах: продажа/отказ двигают op_lead_* связанных лидов
 * и дописывают историю; не-финальные события не трогают лид вовсе.
 */
const FIELD_DEFS: Record<
    string,
    {
        bitrixId: string;
        items?: { code: string; name: string; bitrixId: number }[];
    }
> = {
    op_lead_status: {
        bitrixId: 'OP_LEAD_STATUS',
        items: [
            { code: 'op_lead_status_eight', name: 'Продажа', bitrixId: 8 },
            { code: 'op_lead_status_nine', name: 'Отказ', bitrixId: 9 },
            { code: 'op_lead_status_ten', name: 'Не ца', bitrixId: 10 },
        ],
    },
    op_lead_site_status: {
        bitrixId: 'OP_LEAD_SITE_STATUS',
        items: [
            { code: 'op_lead_site_status3', name: 'Не ЦА', bitrixId: 33 },
            {
                code: 'op_lead_site_status4',
                name: 'Ведётся активная работа',
                bitrixId: 34,
            },
            { code: 'op_lead_site_status5', name: 'Отказ', bitrixId: 55 },
            {
                code: 'op_lead_site_status6',
                name: 'Первый звонок',
                bitrixId: 36,
            },
            { code: 'op_lead_site_status7', name: 'Дозвонились', bitrixId: 37 },
            { code: 'op_lead_site_status8', name: 'Презентация', bitrixId: 38 },
            { code: 'op_lead_site_status9', name: 'Продажа', bitrixId: 39 },
        ],
    },
    op_lead_site_stage: {
        bitrixId: 'OP_LEAD_SITE_STAGE',
        items: [
            {
                code: 'op_lead_site_stage4',
                name: 'Проведена презентация',
                bitrixId: 84,
            },
            { code: 'op_lead_site_stage8', name: 'Отказ', bitrixId: 88 },
            { code: 'op_lead_site_stage9', name: 'Продажа', bitrixId: 99 },
        ],
    },
    to_presentation_sales: { bitrixId: 'TO_PRESENTATION_SALES' },
    to_sale_deal: { bitrixId: 'TO_SALE_DEAL' },
    op_lead_not_ca_type: {
        bitrixId: 'OP_LEAD_NOT_CA_TYPE',
        items: [
            {
                code: 'op_lead_not_ca_type4',
                name: 'Нет специалистов',
                bitrixId: 44,
            },
        ],
    },
    op_lead_is_boost_sale: { bitrixId: 'OP_LEAD_IS_BOOST_SALE' },
    op_lead_firstprepare_history: { bitrixId: 'OP_LEAD_FIRSTPREPARE_HISTORY' },
    deal_from_lead_id: { bitrixId: 'DEAL_FROM_LEAD_ID' },
    deal_joined_leads: { bitrixId: 'DEAL_JOINED_LEADS' },
    // Анкета после презентации (перенос на связанный лид).
    op_presentation_xvost: { bitrixId: 'OP_PRESENTATION_XVOST' },
    op_presentation_5k: { bitrixId: 'OP_PRESENTATION_5K' },
    op_5k_client: { bitrixId: 'OP_5K_CLIENT' },
};

const makePortal = (extra: typeof FIELD_DEFS = {}) => ({
    getEntityFieldByCode: (_entity: string, code: string) => {
        const def = extra[code] ?? FIELD_DEFS[code];
        return def
            ? { bitrixId: def.bitrixId, items: def.items ?? [] }
            : undefined;
    },
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
    getTimezone: () => 'Europe/Moscow',
});

const makeBitrix = (leadRows: Record<number, Record<string, unknown>>) => {
    const updates: { leadId: number; fields: Record<string, unknown> }[] = [];
    const pendingGets: number[] = [];
    return {
        updates,
        bitrix: {
            batch: {
                lead: {
                    get: (_cmd: string, leadId: number) => {
                        pendingGets.push(leadId);
                    },
                    update: (
                        _cmd: string,
                        leadId: number,
                        fields: Record<string, unknown>,
                    ) => {
                        updates.push({ leadId, fields });
                    },
                },
            },
            api: {
                callBatchWithConcurrency: () => {
                    const result: Record<string, unknown> = {};
                    for (const leadId of pendingGets.splice(0)) {
                        result[`lr_sync_get_${leadId}`] = leadRows[leadId];
                    }
                    return Promise.resolve([{ result }]);
                },
            },
        },
    };
};

/**
 * Анкета из payload отчёта — ровно как её отдаёт геттер контекста
 * (`ctx.presentationSurvey`): нормализованная, пустая по умолчанию.
 */
const surveyOf = (raw?: RawPresentationSurveyValues) =>
    normalizePresentationSurvey(raw);

const makeCtx = (over: Record<string, unknown>) =>
    ({
        lead: null,
        ownerDeal: null,
        presentationSurvey: surveyOf(),
        dto: {},
        ...over,
    }) as never;

describe('EventReportLeadRequestSyncService', () => {
    it('не финал → лиды не читаются и не пишутся', async () => {
        const { bitrix, updates } = makeBitrix({});
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        const result = await service.run(
            makeCtx({ isSuccessSale: false, isFail: false }),
        );
        expect(result.synced).toBe(0);
        expect(updates).toHaveLength(0);
    });

    it('продажа: статус/стадия «Продажа», boost_sale=1, история дописана', async () => {
        const { bitrix, updates } = makeBitrix({
            42: { ID: '42', UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY: ['старое'] },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        const result = await service.run(
            makeCtx({
                isSuccessSale: true,
                isFail: false,
                ownerDeal: { ID: '500', UF_CRM_DEAL_FROM_LEAD_ID: 'L_42' },
            }),
        );

        expect(result.synced).toBe(1);
        const fields = updates[0].fields;
        // Ось слита (2408): исход несёт единый site_status;
        // op_lead_status и site_stage больше не пишутся.
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(39); // Продажа
        expect(fields.UF_CRM_OP_LEAD_STATUS).toBeUndefined();
        expect(fields.UF_CRM_OP_LEAD_SITE_STAGE).toBeUndefined();
        expect(fields.UF_CRM_OP_LEAD_IS_BOOST_SALE).toBe(1);
        const history = fields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history[0]).toBe('старое'); // прошлое не переписано
        expect(history[1]).toContain('Продажа');
        // Атрибуция продажи: заявка помечена сделкой, по которой прошла
        // продажа. Привязок поля не знаем (definitions пусты) → префикс.
        expect(fields.UF_CRM_TO_SALE_DEAL).toBe('D_500');
    });

    /*
     * Поле одиночное: перезапись стёрла бы фактическую атрибуцию продажи —
     * единственное место, где видно, какая заявка привела к деньгам.
     */
    it('связь продажи уже стоит → не перезаписывается', async () => {
        const { bitrix, updates } = makeBitrix({
            42: { ID: '42', UF_CRM_TO_SALE_DEAL: '777' },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );

        await service.run(
            makeCtx({
                isSuccessSale: true,
                isFail: false,
                ownerDeal: { ID: '500', UF_CRM_DEAL_FROM_LEAD_ID: 'L_42' },
            }),
        );

        expect(updates[0].fields.UF_CRM_TO_SALE_DEAL).toBeUndefined();
    });

    /*
     * У поля разрешён ОДИН тип сущности (обычная установка `to_sale_deal`)
     * — значение хранится голым id, а `D_500` Битрикс молча отбросит.
     */
    it('одна привязка в SETTINGS → пишем голый id, без префикса', async () => {
        const { bitrix, updates } = makeBitrix({ 42: { ID: '42' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
            { UF_CRM_TO_SALE_DEAL: { itemNames: {}, crmTypes: ['DEAL'] } },
        );

        await service.run(
            makeCtx({
                isSuccessSale: true,
                isFail: false,
                ownerDeal: { ID: '500', UF_CRM_DEAL_FROM_LEAD_ID: 'L_42' },
            }),
        );

        expect(updates[0].fields.UF_CRM_TO_SALE_DEAL).toBe('500');
    });

    it('отказ с типом «не ЦА»: статусы «Не ЦА» + тип + заметка в историю', async () => {
        const { bitrix, updates } = makeBitrix({
            42: { ID: '42' },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: true,
                lead: { ID: '42' },
                dto: {
                    leadSync: {
                        notCaTypeCode: 'op_lead_not_ca_type4',
                        note: 'Бюджетники, не наш профиль',
                    },
                },
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(33); // Не ЦА
        expect(fields.UF_CRM_OP_LEAD_STATUS).toBeUndefined(); // ось слита
        expect(fields.UF_CRM_OP_LEAD_NOT_CA_TYPE).toBe(44);
        const history = fields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history.join(' ')).toContain('не ЦА');
        expect(history.join(' ')).toContain('Бюджетники');
    });

    it('обычный отказ без типа: статус заявки «Отказ», тип не трогается', async () => {
        const { bitrix, updates } = makeBitrix({ 42: { ID: '42' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: true,
                lead: { ID: '42' },
            }),
        );
        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(55); // Отказ
        expect(fields.UF_CRM_OP_LEAD_STATUS).toBeUndefined(); // ось слита
        expect(fields.UF_CRM_OP_LEAD_NOT_CA_TYPE).toBeUndefined();
    });

    /* ------------------------------------------------------------------ *
     * Автостатус единой оси (2408): любой отчёт двигает op_lead_site_status
     * «только вперёд»; история при этом НЕ пишется (не спамим заявку).
     * ------------------------------------------------------------------ */

    it('автостатус: результативный отчёт → «Дозвонились», без истории', async () => {
        const { bitrix, updates } = makeBitrix({ 42: { ID: '42' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        const result = await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: false,
                isResult: true,
                lead: { ID: '42' },
            }),
        );
        expect(result.synced).toBe(1);
        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(37); // Дозвонились
        expect(fields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY).toBeUndefined();
    });

    it('автостатус: недозвон после «Дозвонились» не понижает — записи нет', async () => {
        const { bitrix, updates } = makeBitrix({
            42: { ID: '42', UF_CRM_OP_LEAD_SITE_STATUS: 37 },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        const result = await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: false,
                isNoResult: true,
                lead: { ID: '42' },
            }),
        );
        expect(result.synced).toBe(0);
        expect(updates).toHaveLength(0);
    });

    it('автостатус: первый недозвон по пустому лиду → «Первый звонок»', async () => {
        const { bitrix, updates } = makeBitrix({ 42: { ID: '42' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: false,
                isNoResult: true,
                lead: { ID: '42' },
            }),
        );
        expect(updates[0].fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(36);
    });

    it('автостатус не перетирает финал: отказ на лиде остаётся отказом', async () => {
        const { bitrix, updates } = makeBitrix({
            42: { ID: '42', UF_CRM_OP_LEAD_SITE_STATUS: 55 },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: false,
                isResult: true,
                lead: { ID: '42' },
            }),
        );
        expect(updates).toHaveLength(0);
    });

    it('связь презентации без финала: пишется ТОЛЬКО выбранный лид — статусы менеджера, to_presentation_sales ∪, история', async () => {
        const { bitrix, updates } = makeBitrix({
            77: { ID: '77', UF_CRM_TO_PRESENTATION_SALES: ['D_5'] },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        const result = await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: false,
                // Контекст компании со своими лидами — они НЕ трогаются.
                ownerDeal: { ID: '500', UF_CRM_DEAL_FROM_LEAD_ID: 'L_42' },
                currentPresDeal: { ID: '900' },
                dto: {
                    leadSync: {
                        leadId: 77,
                        presentationLink: true,
                        siteStatusCode: 'op_lead_site_status4',
                        siteStageCode: 'op_lead_site_stage4',
                    },
                },
            }),
        );
        expect(result.synced).toBe(1);
        expect(updates).toHaveLength(1);
        expect(updates[0].leadId).toBe(77);
        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(34);
        // siteStageCode старых сборок принимается, но игнорируется (ось слита).
        expect(fields.UF_CRM_OP_LEAD_SITE_STAGE).toBeUndefined();
        expect(fields.UF_CRM_TO_PRESENTATION_SALES).toEqual(['D_5', 'D_900']);
        const history = fields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history.join(' ')).toContain('Презентация связана с заявкой');
    });

    it('связь презентации: сделка презентации создаётся этим же отчётом (currentPresDeal нет) → линк не пишется, статусы пишутся', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            makeCtx({
                isSuccessSale: false,
                isFail: false,
                currentPresDeal: null,
                dto: {
                    leadSync: {
                        leadId: 77,
                        presentationLink: true,
                        siteStageCode: 'op_lead_site_stage4',
                    },
                },
            }),
        );
        const fields = updates[0].fields;
        expect(fields.UF_CRM_TO_PRESENTATION_SALES).toBeUndefined();
        // Стадия игнорируется (ось слита) — осталась только история.
        expect(fields.UF_CRM_OP_LEAD_SITE_STAGE).toBeUndefined();
        const history = fields.UF_CRM_OP_LEAD_FIRSTPREPARE_HISTORY as string[];
        expect(history.join(' ')).toContain('Презентация связана с заявкой');
    });

    /* ------------------------------------------------------------------ *
     * Анкета проведённой презентации → связанный лид.
     * Источник — лид контекста (в него анкету пишет фрейм); цель — заявка,
     * выбранная менеджером в модалке. Себе самому не пишется.
     * ------------------------------------------------------------------ */

    const SURVEY_CTX_LEAD = {
        ID: '42',
        UF_CRM_OP_PRESENTATION_XVOST: 'Дожать по хвосту',
        UF_CRM_OP_PRESENTATION_5K: 'Сводка 5К',
        UF_CRM_OP_5K_CLIENT: 'Хочет замену Консультанта',
    };

    const surveyCtx = (over: Record<string, unknown> = {}) =>
        makeCtx({
            isSuccessSale: false,
            isFail: false,
            isPresentationDone: true,
            lead: SURVEY_CTX_LEAD,
            currentPresDeal: null,
            dto: {
                leadSync: {
                    leadId: 77,
                    presentationLink: true,
                    siteStageCode: 'op_lead_site_stage4',
                },
            },
            ...over,
        });

    it('анкета переносится на связанный лид, пустые значения не затирают', async () => {
        const { bitrix, updates } = makeBitrix({
            77: { ID: '77', UF_CRM_OP_PRESENTATION_XVOST: 'старый хвост' },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            surveyCtx({
                lead: {
                    ...SURVEY_CTX_LEAD,
                    UF_CRM_OP_PRESENTATION_5K: '   ', // не заполнено
                },
            }),
        );

        const fields = updates[0].fields;
        // Скаляр перезаписан значением последней проведённой.
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBe('Дожать по хвосту');
        expect(fields.UF_CRM_OP_5K_CLIENT).toBe('Хочет замену Консультанта');
        // Пустой ответ не затирает то, что уже стоит на заявке.
        expect(fields.UF_CRM_OP_PRESENTATION_5K).toBeUndefined();
    });

    /*
     * «Отчёт о презентации» из восьми пунктов (02.12.2026): два новых поля
     * едут на заявку тем же списком кодов, что и весь состав анкеты.
     */
    it('новые пункты отчёта о презентации доезжают на связанный лид', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal({
                op_pres_interlocutor_post: {
                    bitrixId: 'OP_PRES_INTERLOCUTOR_POST',
                },
                op_pres_company_plan: { bitrixId: 'OP_PRES_COMPANY_PLAN' },
            }) as never,
        );
        await service.run(
            surveyCtx({
                presentationSurvey: surveyOf({
                    talk: {
                        op_pres_interlocutor_post: 'Главный бухгалтер',
                        op_pres_company_plan: 'Отправить КП & созвон',
                    },
                }),
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRES_INTERLOCUTOR_POST).toBe(
            'Главный бухгалтер',
        );
        // Тот же строгий вид экранирования, что у всего состава.
        expect(fields.UF_CRM_OP_PRES_COMPANY_PLAN).toBe(
            'Отправить КП %26 созвон',
        );
    });

    /*
     * Запись на связанный лид уходит batch-командой (lead.update волны 2):
     * многострочные ответы обязаны быть экранированы в %0A.
     */
    it('многострочная анкета доезжает на связанный лид с %0A', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            surveyCtx({
                lead: {
                    ...SURVEY_CTX_LEAD,
                    UF_CRM_OP_PRESENTATION_XVOST: 'строка 1\nстрока 2',
                },
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBe('строка 1%0Aстрока 2');
        expect(String(fields.UF_CRM_OP_PRESENTATION_XVOST)).not.toMatch(
            /[\r\n]/,
        );
    });

    it('связанный лид и есть лид контекста → анкета не пишется (ответы уже там)', async () => {
        const { bitrix, updates } = makeBitrix({
            42: { ID: '42' },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            surveyCtx({
                dto: {
                    leadSync: {
                        leadId: 42, // тот же лид
                        presentationLink: true,
                        siteStageCode: 'op_lead_site_stage4',
                    },
                },
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBeUndefined();
        expect(fields.UF_CRM_OP_5K_CLIENT).toBeUndefined();
        // Стадия игнорируется (ось слита); автостатус единой оси при
        // проведённой презентации двигает статус на «Презентация».
        expect(fields.UF_CRM_OP_LEAD_SITE_STAGE).toBeUndefined();
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(38);
    });

    it('лида-источника в контексте нет → анкета молча пропускается', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(surveyCtx({ lead: null }));

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBeUndefined();
        expect(fields.UF_CRM_OP_LEAD_SITE_STAGE).toBeUndefined();
        // Автостатус: презентация проведена → «Презентация».
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(38);
    });

    /* ------------------------------------------------------------------ *
     * Анкета ИЗ PAYLOAD отчёта: ответы этого прогона главнее перечитанного
     * лида. Иначе один отчёт писал бы в сделки свежие ответы, а в
     * связанную заявку — прошлые (или ничего, когда лид пуст).
     * ------------------------------------------------------------------ */

    it('payload побеждает прошлые ответы лида контекста; коды вне payload берутся с лида', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            surveyCtx({
                // Лид контекста хранит анкету ПРОШЛОЙ презентации.
                lead: {
                    ID: '42',
                    UF_CRM_OP_PRESENTATION_XVOST: 'прошлый хвост',
                    UF_CRM_OP_5K_CLIENT: 'прошлый ответ 5К',
                    UF_CRM_OP_PRESENTATION_5K: 'прошлая сводка',
                },
                presentationSurvey: surveyOf({
                    xvost: 'хвост ЭТОГО отчёта',
                    fiveK: { op_5k_client: 'ответ ЭТОГО отчёта' },
                }),
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBe('хвост ЭТОГО отчёта');
        expect(fields.UF_CRM_OP_5K_CLIENT).toBe('ответ ЭТОГО отчёта');
        // Кода нет в payload — легаси-путь (перенос с лида) сохранён.
        expect(fields.UF_CRM_OP_PRESENTATION_5K).toBe('прошлая сводка');
    });

    it('лида контекста нет, ответы в payload → связанная заявка их получает', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            surveyCtx({
                lead: null, // встройка в сделку: лида в контексте нет
                presentationSurvey: surveyOf({
                    xvost: 'хвост из payload',
                    fiveKSummary: 'сводка из payload',
                }),
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBe('хвост из payload');
        expect(fields.UF_CRM_OP_PRESENTATION_5K).toBe('сводка из payload');
    });

    /*
     * ОДИН ЛИД — ОДИН ПИСАТЕЛЬ. Состав анкеты до лида контекста уже доехал
     * ОСНОВНЫМ батчем (свой update у владельца-лида, команда зеркала
     * `survey_lead_*` у владельца-компании/сделки). Волна 2 идёт ПОСЛЕ него,
     * поэтому вторая команда на тот же лид не «дублировала» бы, а
     * ПЕРЕЗАПИСЫВАЛА бы уже записанное — и выиграл бы тот писатель, что
     * позже, независимо от того, чей состав и чьё экранирование сильнее.
     */
    it('связанный лид и есть лид контекста → волна 2 анкету НЕ переписывает', async () => {
        const { bitrix, updates } = makeBitrix({ 42: { ID: '42' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            surveyCtx({
                presentationSurvey: surveyOf({ xvost: 'хвост из payload' }),
                dto: {
                    leadSync: {
                        leadId: 42, // тот же лид
                        presentationLink: true,
                    },
                },
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBeUndefined();
        // Себя самого лид донором не служит: снапшот init-фазы не едет.
        expect(fields.UF_CRM_OP_5K_CLIENT).toBeUndefined();
        // Остальная работа волны 2 на месте: автостатус единой оси.
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(38);
    });

    it('многострочный ответ из payload доезжает с %0A', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            surveyCtx({
                lead: null,
                presentationSurvey: surveyOf({
                    xvost: 'строка 1\nстрока 2',
                }),
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBe('строка 1%0Aстрока 2');
    });

    it('презентация не проведена → анкета связанному лиду не переносится', async () => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(surveyCtx({ isPresentationDone: false }));

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBeUndefined();
    });

    it('финал без связи презентации: другие лиды анкету не получают', async () => {
        const { bitrix, updates } = makeBitrix({
            42: { ID: '42' },
        });
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );
        await service.run(
            makeCtx({
                isSuccessSale: true,
                isFail: false,
                isPresentationDone: true,
                lead: SURVEY_CTX_LEAD,
                ownerDeal: null,
                dto: {},
            }),
        );

        const fields = updates[0].fields;
        expect(fields.UF_CRM_OP_PRESENTATION_XVOST).toBeUndefined();
        expect(fields.UF_CRM_OP_LEAD_SITE_STATUS).toBe(39); // финал отработал
    });
});

/**
 * ОДИН ОТВЕТ — ОДНО ЭКРАНИРОВАНИЕ У ВСЕХ ПИСАТЕЛЕЙ.
 *
 * Ответ анкеты это СВОБОДНЫЙ текст менеджера, а значения batch-команд
 * вклеиваются в query-строку `cmd` сырыми (экранируется только `=` в ключе,
 * см. `BatchApiService.dictToQueryString`). У одного и того же ответа в
 * одном отчёте два писателя: основной батч (модель полей → зеркало лида) и
 * волна 2 лид-синка. Разойдись они в способе экранирования — выиграл бы
 * тот, кто ПОЗЖЕ, то есть волна 2, и в заявку легло бы «Гарант » вместо
 * «Гарант & КонсультантПлюс», а хвост уехал бы мусорным параметром команды.
 *
 * Поэтому сверка идёт БАЙТ В БАЙТ, а не «оба непустые».
 */
describe('Анкета: два писателя одного ответа сходятся байт в байт', () => {
    /** Все четыре опасных символа разом: `&`, `%`, `+`, перенос строки. */
    const DIRTY =
        'Гарант & КонсультантПлюс: скидка 50% + НДС\nзвонить на +7 900 123-45-67';
    const ESCAPED =
        'Гарант %26 КонсультантПлюс: скидка 50%25 %2B НДС%0Aзвонить на ' +
        '%2B7 900 123-45-67';

    /** Контекст одного отчёта: лид 42, презентация связана с заявкой 77. */
    const dirtyCtx = () =>
        makeCtx({
            isSuccessSale: false,
            isFail: false,
            isPresentationDone: true,
            lead: { ID: '42' },
            presentationSurvey: surveyOf({ xvost: DIRTY }),
            dto: { leadSync: { leadId: 77, presentationLink: true } },
        });

    /** Писатель №1: основной батч — зеркало анкеты на лид. */
    const mirrorFields = (ctx: unknown) =>
        new EventReportEntityFieldsModel(
            makePortal() as never,
            ctx as never,
            EEventReportEntityType.LEAD,
        ).toPresentationSurveyFields();

    /** Писатель №2: волна 2 лид-синка — команда lead.update заявке. */
    const wave2Fields = async (ctx: unknown) => {
        const { bitrix, updates } = makeBitrix({ 77: { ID: '77' } });
        await new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        ).run(ctx as never);
        return updates[0].fields;
    };

    it('связанная заявка получает ТЕ ЖЕ БАЙТЫ, что и лид основного батча', async () => {
        const ctx = dirtyCtx();

        const mirror = mirrorFields(ctx);
        const wave2 = await wave2Fields(ctx);

        expect(mirror.UF_CRM_OP_PRESENTATION_XVOST).toBe(ESCAPED);
        expect(wave2.UF_CRM_OP_PRESENTATION_XVOST).toBe(
            mirror.UF_CRM_OP_PRESENTATION_XVOST,
        );
    });

    it('ни один писатель не отдаёт символы, рвущие query-строку команды', async () => {
        const ctx = dirtyCtx();

        const values = [
            String(mirrorFields(ctx).UF_CRM_OP_PRESENTATION_XVOST),
            String((await wave2Fields(ctx)).UF_CRM_OP_PRESENTATION_XVOST),
        ];

        for (const value of values) {
            // `&` разрезал бы команду, `+` доехал бы пробелом, сырой перенос
            // — подчёркиванием в карточке.
            expect(value).not.toContain('&');
            expect(value).not.toContain('+');
            expect(value).not.toMatch(/[\r\n]/);
            // `%` остался только в собственных escape-последовательностях.
            expect(value.replace(/%(25|2B|26|0A)/g, '')).not.toContain('%');
        }
    });
});

/*
 * Синк — хвост отчёта: он идёт ПОСЛЕ основной пачки, и отчёт без него
 * верен. Строгим его не делали (04.12.2026): упади синк исключением, отчёт
 * получил бы `failed`, менеджер отправил бы его снова — и задвоил основную
 * запись.
 */
describe('EventReportLeadRequestSyncService — хвост отчёта', () => {
    it('Битрикс не принял пачку записи — синк не бросает, его волны нестрогие', async () => {
        const options: unknown[] = [];
        const bitrix = {
            batch: { lead: { get: () => undefined, update: () => undefined } },
            api: {
                callBatchWithConcurrency: (_limit: number, opts?: unknown) => {
                    options.push(opts);
                    // Чтение прошло, запись — «Skipping failed batch».
                    return Promise.resolve(
                        options.length === 1
                            ? [{ result: { lr_sync_get_42: { ID: '42' } } }]
                            : [],
                    );
                },
            },
        };
        const service = new EventReportLeadRequestSyncService(
            bitrix as never,
            makePortal() as never,
        );

        await expect(
            service.run(
                makeCtx({
                    isSuccessSale: true,
                    isFail: false,
                    ownerDeal: { ID: '500', UF_CRM_DEAL_FROM_LEAD_ID: 'L_42' },
                }),
            ),
        ).resolves.toMatchObject({ synced: 1 });
        expect(options).toEqual([undefined, undefined]);
    });
});
