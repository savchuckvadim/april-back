import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { buildPresentationSurveySnapshot } from '../../presentation-flow/lib/presentation-survey-snapshot';
import { buildZprSurveySnapshot } from '../../zpr-flow/lib/zpr-survey-snapshot';
import { EventReportContext } from '../services/context/event-report.context';
import {
    EContactRole,
    EventReportContactFieldsModel,
} from '../services/entity/event-report-contact-fields.model';
import {
    EDealRole,
    EventReportEntityFieldsModel,
} from '../services/entity/event-report-entity-fields.model';
import {
    EEventReportEntityType,
    EventReportEntityType,
} from '../services/init/event-report-init.types';
import { EventReportLeadRequestSyncService } from '../services/lead/event-report-lead-request-sync.service';

// В рантайме плагины dayjs расширяются при импорте @lib/shared/lib/date.
dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * «ЗОЛОТОЙ» запрос: ровно то, что шлёт нынешний фрейм на проде — прежний
 * состав «5К/Хвост» и ОБЕ сводки. Запись по всем назначениям сверяется
 * ЦЕЛИКОМ (каждое поле каждой команды), а не по набору ключей: отчёт из
 * восьми пунктов не должен изменить для старого фрейма ни одного байта.
 *
 * Ожидания сняты с кода до переделки (863c8eba) и совпадают с ним.
 */
const SURVEY = {
    xvost: 'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Понравилось\nЧТО ПРЕДЛОЖИЛИ: Проф',
    fiveKSummary: 'КЛИЕНТ: Кадры\nКОНКУРЕНТ: Консультант',
    fiveK: {
        op_5k_client: 'Кадры',
        op_5k_company: 'Три филиала',
        op_5k_colleagues: 'Бухгалтер Ольга',
        op_5k_competitor: 'Консультант',
        op_5k_criteria: 'Цена & сроки',
    },
    talk: {
        op_xvost_desire: 'Хочу подумать',
        op_xvost_offered: 'Проф',
        op_xvost_price_reaction: 'Дорого',
        op_xvost_decision_process: 'Директор',
        op_xvost_decision_way: 'Созвон',
    },
};

/** Детальные ответы и сводки — так, как они уезжают в CRM batch-командой. */
const CRM_SURVEY = {
    UF_CRM_OP_PRESENTATION_XVOST:
        'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Понравилось%0AЧТО ПРЕДЛОЖИЛИ: Проф',
    UF_CRM_OP_PRESENTATION_5K: 'КЛИЕНТ: Кадры%0AКОНКУРЕНТ: Консультант',
    UF_CRM_OP_5K_CLIENT: 'Кадры',
    UF_CRM_OP_5K_COMPANY: 'Три филиала',
    UF_CRM_OP_5K_COLLEAGUES: 'Бухгалтер Ольга',
    UF_CRM_OP_5K_COMPETITOR: 'Консультант',
    UF_CRM_OP_5K_CRITERIA: 'Цена %26 сроки',
    UF_CRM_OP_XVOST_DESIRE: 'Хочу подумать',
    UF_CRM_OP_XVOST_OFFERED: 'Проф',
    UF_CRM_OP_XVOST_PRICE_REACTION: 'Дорого',
    UF_CRM_OP_XVOST_DECISION_PROCESS: 'Директор',
    UF_CRM_OP_XVOST_DECISION_WAY: 'Созвон',
};

const PRES_COMMENTS = {
    UF_CRM_PRES_COMMENTS: [
        '02.12.2026 12:00:00 Презентация состоялась: ООО Ромашка — Хвост: ' +
            'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Понравилось — ЧТО ПРЕДЛОЖИЛИ: Проф',
    ],
};

/** Анкетные поля и лента презентаций заведены на всех сущностях. */
const portal = {
    getTimezone: () => 'Europe/Moscow',
    getEntityFieldByCode: (_entity: string, code: string) =>
        code.startsWith('op_5k_') ||
        code.startsWith('op_xvost_') ||
        code.startsWith('op_presentation_') ||
        code === 'pres_comments'
            ? { bitrixId: code.toUpperCase(), items: [] }
            : undefined,
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
    getPortal: () => ({ domain: 'd.b24.ru' }),
};

const REPORT_CONTACT = { ID: '77', NAME: 'Иван' };

const ctx = new EventReportContext(
    {
        presentation: { isPresentationDone: true, survey: SURVEY },
        currentTask: { eventType: 'presentation', name: 'ООО Ромашка' },
        report: { resultStatus: 'result', description: 'Клиент думает' },
        leadSync: { leadId: 88, presentationLink: true },
    } as never,
    portal as never,
    {
        entityType: 'company',
        entityId: 7,
        lead: { ID: '42' },
        company: { ID: '7' },
        currentBaseDeal: { ID: '500' },
        currentPresDeal: null,
        reportContact: REPORT_CONTACT,
        planContact: null,
    } as never,
    new Date('2026-12-02T09:00:00.000Z'),
);

const entityFields = (
    entityType: EventReportEntityType,
    role: (typeof EDealRole)[keyof typeof EDealRole] | null = null,
) =>
    new EventReportEntityFieldsModel(
        portal as never,
        ctx,
        entityType,
        (role
            ? { deal: { ID: '500' }, role, presentationHappenedHere: true }
            : null) as never,
    ).toFields();

describe('Золотой запрос старого фрейма: запись целиком', () => {
    it('лид', () => {
        expect(entityFields(EEventReportEntityType.LEAD)).toEqual({
            ...CRM_SURVEY,
            ...PRES_COMMENTS,
        });
    });

    it.each([EDealRole.BASE, EDealRole.PRESENTATION] as const)(
        'сделка роли %s',
        role => {
            expect(entityFields(EEventReportEntityType.DEAL, role)).toEqual({
                ...CRM_SURVEY,
                ...PRES_COMMENTS,
            });
        },
    );

    it('компания — только сводки и лента', () => {
        expect(entityFields(EEventReportEntityType.COMPANY)).toEqual({
            UF_CRM_OP_PRESENTATION_XVOST:
                CRM_SURVEY.UF_CRM_OP_PRESENTATION_XVOST,
            UF_CRM_OP_PRESENTATION_5K: CRM_SURVEY.UF_CRM_OP_PRESENTATION_5K,
            ...PRES_COMMENTS,
        });
    });

    it('контакт отчёта — сводки и блоки, «Должность» не трогается', () => {
        const out = new EventReportContactFieldsModel(
            portal as never,
            ctx,
            REPORT_CONTACT,
            new Set([EContactRole.REPORT]),
        ).toFields();

        expect(out).toEqual(CRM_SURVEY);
    });

    it('заявка, связанная с презентацией, — весь состав анкеты', async () => {
        const updates: Array<{ id: number; fields: Record<string, unknown> }> =
            [];
        const pendingGets: number[] = [];
        const bitrix = {
            batch: {
                lead: {
                    get: (_cmd: string, id: number) => pendingGets.push(id),
                    update: (
                        _cmd: string,
                        id: number,
                        fields: Record<string, unknown>,
                    ) => updates.push({ id, fields }),
                },
            },
            api: {
                callBatchWithConcurrency: () => {
                    const result: Record<string, unknown> = {};
                    for (const id of pendingGets.splice(0)) {
                        result[`lr_sync_get_${id}`] = { ID: String(id) };
                    }
                    return Promise.resolve([{ result }]);
                },
            },
        };

        await new EventReportLeadRequestSyncService(
            bitrix as never,
            portal as never,
        ).run(ctx);

        expect(updates).toEqual([{ id: 88, fields: CRM_SURVEY }]);
    });

    it('снимок смарта «Презентации»', () => {
        expect(
            buildPresentationSurveySnapshot({
                portal: portal as never,
                survey: ctx.presentationSurvey,
                lead: { ID: '42' },
                baseDeal: { ID: '500' },
            }),
        ).toEqual({
            PRES_5K_SUMMARY: SURVEY.fiveKSummary,
            PRES_XVOST: SURVEY.xvost,
            PRES_5K_CLIENT: 'Кадры',
            PRES_5K_COMPANY: 'Три филиала',
            PRES_5K_COLLEAGUES: 'Бухгалтер Ольга',
            PRES_5K_COMPETITOR: 'Консультант',
            PRES_5K_CRITERIA: 'Цена & сроки',
            PRES_XVOST_DESIRE: 'Хочу подумать',
            PRES_XVOST_OFFERED: 'Проф',
            PRES_XVOST_PRICE_REACTION: 'Дорого',
            PRES_XVOST_DECISION_PROCESS: 'Директор',
            PRES_XVOST_DECISION_WAY: 'Созвон',
        });
    });

    it('снимок смарта ЗПР — только сводки', () => {
        expect(
            buildZprSurveySnapshot({
                portal: portal as never,
                baseDeal: { ID: '500' },
                company: { ID: '7' },
                lead: { ID: '42' },
                survey: ctx.presentationSurvey,
            }),
        ).toEqual({
            ZPR_XVOST: SURVEY.xvost,
            ZPR_5K_SUMMARY: SURVEY.fiveKSummary,
        });
    });
});
