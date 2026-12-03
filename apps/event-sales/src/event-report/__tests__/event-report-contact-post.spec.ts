import {
    buildSurveyTemplateText,
    normalizePresentationSurvey,
    PRESENTATION_REPORT_TEMPLATES,
} from '../../shared/presentation-survey';
import { EventReportContext } from '../services/context/event-report.context';
import {
    EContactRole,
    EventReportContactFieldsModel,
} from '../services/entity/event-report-contact-fields.model';
import {
    CONTACT_POST_FIELD,
    CONTACT_POST_MAX_LENGTH,
    contactPostFromSurvey,
} from '../services/entity/event-report-contact-post';
import { EventReportEntityFlowService } from '../services/entity/event-report-entity-flow.service';

/**
 * «Должность собеседника» — и в СТАНДАРТНОЕ поле контакта «Должность»
 * (решение владельца 02.12.2026): только в пустое, тем же update контакта,
 * что и остальные поля отчёта.
 */
const surveyOf = (post: string) =>
    normalizePresentationSurvey({
        talk: { op_pres_interlocutor_post: post },
    });

describe('contactPostFromSurvey', () => {
    it('поле пустое — пишется ответ менеджера', () => {
        expect(contactPostFromSurvey({ ID: '77' }, surveyOf('Директор'))).toBe(
            'Директор',
        );
        expect(
            contactPostFromSurvey({ ID: '77', POST: '  ' }, surveyOf('Юрист')),
        ).toBe('Юрист');
    });

    it('должность уже заполнена — не трогаем', () => {
        expect(
            contactPostFromSurvey(
                { ID: '77', POST: 'Главный бухгалтер' },
                surveyOf('Директор'),
            ),
        ).toBeNull();
    });

    it('пункт не заполнен — писать нечего', () => {
        expect(
            contactPostFromSurvey({ ID: '77' }, normalizePresentationSurvey()),
        ).toBeNull();
    });

    it('без вопросов шаблона, одной строкой и в длину поля', () => {
        const template = buildSurveyTemplateText(
            PRESENTATION_REPORT_TEMPLATES[0],
        );
        expect(
            contactPostFromSurvey(
                { ID: '77' },
                surveyOf(`${template}\nГлавный\n  бухгалтер`),
            ),
        ).toBe('Главный бухгалтер');

        const long = contactPostFromSurvey(
            { ID: '77' },
            surveyOf('я'.repeat(CONTACT_POST_MAX_LENGTH + 50)),
        );
        expect(long).toHaveLength(CONTACT_POST_MAX_LENGTH);
    });
});

const makePortal = () => ({
    getEntityFieldByCode: () => undefined,
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
    getPortal: () => ({ domain: 'd.b24.ru' }),
    getTimezone: () => 'Europe/Moscow',
});

const makeCtx = (reportContact: Record<string, unknown> | null) =>
    new EventReportContext(
        {
            currentTask: { eventType: 'presentation', name: 'ООО Ромашка' },
            report: {
                resultStatus: 'result',
                description: '',
                workStatus: { current: { code: 'inJob' } },
            },
            presentation: {
                isPresentationDone: true,
                survey: {
                    talk: { op_pres_interlocutor_post: 'Главный & бухгалтер' },
                },
            },
        } as never,
        makePortal() as never,
        {
            entityType: 'company',
            entityId: 7,
            company: { ID: '7' },
            lead: null,
            currentBaseDeal: null,
            reportContact,
            planContact: null,
        } as never,
        new Date('2026-12-02T09:00:00.000Z'),
    );

const contactFields = (contact: Record<string, unknown>) =>
    new EventReportContactFieldsModel(
        makePortal() as never,
        makeCtx(contact),
        contact,
        new Set([EContactRole.REPORT]),
    ).toFields();

describe('EventReportContactFieldsModel × «Должность»', () => {
    it('пустая должность контакта отчёта — пишется, строгое экранирование', () => {
        const out = contactFields({ ID: '77', POST: '' });

        expect(out[CONTACT_POST_FIELD]).toBe('Главный %26 бухгалтер');
    });

    it('заполненная должность — ключа в update нет вовсе', () => {
        const out = contactFields({ ID: '77', POST: 'Директор' });

        expect(out).not.toHaveProperty(CONTACT_POST_FIELD);
    });
});

describe('EventReportEntityFlowService × «Должность» контакта', () => {
    const queue = (reportContact: Record<string, unknown> | null) => {
        const updates: Array<{ cmd: string; fields: Record<string, unknown> }> =
            [];
        const bitrix = {
            batch: {
                company: { update: () => undefined },
                lead: { update: () => undefined },
                deal: { update: () => undefined },
                contact: {
                    update: (
                        cmd: string,
                        _id: number,
                        fields: Record<string, unknown>,
                    ) => updates.push({ cmd, fields }),
                },
            },
        };
        new EventReportEntityFlowService(
            bitrix as never,
            makePortal() as never,
        ).queue(makeCtx(reportContact));
        return updates;
    };

    it('должность уезжает той же командой update_contact_<id>', () => {
        const updates = queue({ ID: '77' });

        expect(updates).toHaveLength(1);
        expect(updates[0].cmd).toBe('update_contact_77');
        expect(updates[0].fields[CONTACT_POST_FIELD]).toBe(
            'Главный %26 бухгалтер',
        );
    });

    it('контакта нет — команды контакту нет', () => {
        expect(queue(null)).toEqual([]);
    });
});
