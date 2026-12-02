import { Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import {
    EDealRole,
    EventReportEntityFieldsModel,
} from '../services/entity/event-report-entity-fields.model';
import { EventReportContext } from '../services/context/event-report.context';
import {
    EEventReportEntityType,
    EventReportEntityType,
} from '../services/init/event-report-init.types';

// В рантайме плагины dayjs расширяются при импорте @lib/shared/lib/date.
dayjs.extend(utc);
dayjs.extend(timezone);

/**
 * «Отчёт о презентации» из восьми пунктов (02.12.2026) в основном потоке
 * отчёта: куда ложатся два новых поля, что получают читатели сводок, что
 * будет на портале без новых полей и что старый фрейм ничего не теряет.
 */
const uf = (code: string): string => `UF_CRM_${code.toUpperCase()}`;

const POST = uf('op_pres_interlocutor_post');
const PLAN = uf('op_pres_company_plan');
const COMPETITOR = uf('op_5k_competitor');
const DESIRE = uf('op_xvost_desire');
const WAY = uf('op_xvost_decision_way');
const XVOST = uf('op_presentation_xvost');
const FIVE_K = uf('op_presentation_5k');
const COMMENTS = uf('pres_comments');
const HISTORY = uf('op_mhistory');

/** Восемь пунктов так, как их пришлёт новый фрейм: без сводок. */
const REPORT = {
    fiveK: { op_5k_competitor: 'Консультант, до марта, 12 000 в месяц' },
    talk: {
        op_pres_interlocutor_post: 'Главный бухгалтер',
        op_xvost_desire: 'Хочу — что понравилось: судебная практика',
        op_xvost_offered: 'Проф, 15 000',
        op_xvost_price_reaction: 'Дорого, но обсуждаемо',
        op_xvost_decision_process: 'Решает директор',
        op_xvost_decision_way: 'Созвон в пятницу',
        op_pres_company_plan: 'Отправить КП',
    },
};

/** Ожидаемая сводка «Хвоста» — восемь пунктов, batch-экранирование. */
const REPORT_SUMMARY = [
    'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Главный бухгалтер',
    'С КАКОЙ СИСТЕМОЙ РАБОТАЕТ: Консультант, до марта, 12 000 в месяц',
    'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Хочу — что понравилось: судебная практика',
    'КОМПЛЕКТ И ЦЕНА: Проф, 15 000',
    'РЕАКЦИЯ НА ЦЕНУ: Дорого, но обсуждаемо',
    'КТО И КАК ПРИНИМАЕТ РЕШЕНИЕ: Решает директор',
    'О ЧЁМ ДОГОВОРИЛИСЬ: Созвон в пятницу',
    'ПЛАНЫ ПО КОМПАНИИ: Отправить КП',
].join('%0A');

/**
 * Портал: всё анкетное, лента презентаций и «ОП История» установлены на
 * всех сущностях (так проверяется СОСТАВ записи у цели, а не реестр
 * портала); `missing` убирает поля, которых на портале нет.
 */
const makePortal = (missing: readonly string[] = []) => ({
    getTimezone: () => 'Europe/Moscow',
    getEntityFieldByCode: (_entity: string, code: string) => {
        const known =
            code.startsWith('op_5k_') ||
            code.startsWith('op_xvost_') ||
            code.startsWith('op_pres_') ||
            code.startsWith('op_presentation_') ||
            code === 'pres_comments' ||
            code === 'op_mhistory';
        if (!known || missing.includes(code)) return undefined;
        return { bitrixId: code.toUpperCase(), items: [] };
    },
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
    getPortal: () => ({ domain: 'd.b24.ru' }),
});

const makeCtx = (
    survey: Record<string, unknown> | undefined,
    portal: unknown = makePortal(),
    description = 'Клиент думает',
    rows: { lead?: object; company?: object } = {},
) =>
    new EventReportContext(
        {
            presentation: { isPresentationDone: true, survey },
            currentTask: { eventType: 'presentation', name: 'ООО Ромашка' },
            report: { resultStatus: 'result', description },
        } as never,
        portal as never,
        {
            entityType: 'company',
            entityId: 7,
            lead: rows.lead ?? { ID: '42' },
            company: rows.company ?? { ID: '7' },
            currentPresDeal: null,
        } as never,
        new Date('2026-12-02T09:00:00.000Z'),
    );

const fieldsOf = (
    ctx: EventReportContext,
    entityType: EventReportEntityType,
    portal: unknown = makePortal(),
) =>
    new EventReportEntityFieldsModel(
        portal as never,
        ctx,
        entityType,
        (entityType === EEventReportEntityType.DEAL
            ? {
                  deal: null,
                  role: EDealRole.BASE,
                  presentationHappenedHere: true,
              }
            : null) as never,
    ).toFields();

describe('Отчёт о презентации из восьми пунктов: запись по сущностям', () => {
    it.each([EEventReportEntityType.LEAD, EEventReportEntityType.DEAL])(
        '%s получает все восемь пунктов, включая два новых поля',
        entityType => {
            const out = fieldsOf(makeCtx(REPORT), entityType);

            expect(out[POST]).toBe('Главный бухгалтер');
            expect(out[COMPETITOR]).toBe(
                'Консультант, до марта, 12 000 в месяц',
            );
            expect(out[DESIRE]).toBe(
                'Хочу — что понравилось: судебная практика',
            );
            expect(out[WAY]).toBe('Созвон в пятницу');
            expect(out[PLAN]).toBe('Отправить КП');
        },
    );

    /*
     * Детальных полей на компании по реестру нет (как и у «Хвоста»): там
     * они означали бы «последний ответ по любой из сделок». Компания читает
     * только сводки — и без сводок от фрейма осталась бы пустой.
     */
    it('компания получает только сводки — собранные из восьми пунктов', () => {
        const out = fieldsOf(makeCtx(REPORT), EEventReportEntityType.COMPANY);

        expect(out[XVOST]).toBe(REPORT_SUMMARY);
        expect(out[FIVE_K]).toBe(
            'КОНКУРЕНТ: Консультант, до марта, 12 000 в месяц',
        );
        expect(out[POST]).toBeUndefined();
        expect(out[PLAN]).toBeUndefined();
        expect(out[DESIRE]).toBeUndefined();
    });

    it('лента презентаций получает восемь пунктов в записи «Хвост»', () => {
        const out = fieldsOf(makeCtx(REPORT), EEventReportEntityType.DEAL);
        const [entry] = out[COMMENTS] as string[];

        expect(entry).toContain('Презентация состоялась: ООО Ромашка');
        expect(entry).toContain(
            'Хвост: ДОЛЖНОСТЬ СОБЕСЕДНИКА: Главный бухгалтер — С КАКОЙ СИСТЕМОЙ РАБОТАЕТ',
        );
        expect(entry).toContain('ПЛАНЫ ПО КОМПАНИИ: Отправить КП');
    });

    /*
     * «Поля нет — блок молчит»: новые поля ставятся на порталы отдельно,
     * портал за порталом. До установки пункт пропускается с предупреждением,
     * остальные пункты и сам отчёт пишутся как обычно.
     */
    it('новых полей нет на портале — пункты молчат, остальное пишется', () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const portal = makePortal([
            'op_pres_interlocutor_post',
            'op_pres_company_plan',
        ]);

        const out = fieldsOf(
            makeCtx(REPORT, portal),
            EEventReportEntityType.LEAD,
            portal,
        );

        expect(out[POST]).toBeUndefined();
        expect(out[PLAN]).toBeUndefined();
        expect(out[DESIRE]).toBe('Хочу — что понравилось: судебная практика');
        expect(out[COMPETITOR]).toBe('Консультант, до марта, 12 000 в месяц');
        // Сводка не зависит от того, установлены ли детальные поля.
        expect(out[XVOST]).toBe(REPORT_SUMMARY);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('op_pres_interlocutor_post'),
        );
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('op_pres_company_plan'),
        );
        warn.mockRestore();
    });
});

describe('Старый фрейм и необязательный комментарий', () => {
    /*
     * Старая сборка шлёт прежний состав целиком и сводки сама. Ни один её
     * ответ не теряется, сводки — её собственные, новых полей не появляется.
     */
    it('прежний состав со сводками пишется ровно как раньше', () => {
        const legacy = {
            xvost: 'Сводка фрейма',
            fiveKSummary: 'Пять К фрейма',
            fiveK: {
                op_5k_client: 'Кадры',
                op_5k_company: 'Три филиала',
                op_5k_colleagues: 'Бухгалтер Ольга',
                op_5k_competitor: 'Консультант',
                op_5k_criteria: 'Цена',
            },
            talk: {
                op_xvost_desire: 'Понравилось',
                op_xvost_offered: 'Проф',
                op_xvost_price_reaction: 'Дорого',
                op_xvost_decision_process: 'Директор',
                op_xvost_decision_way: 'Созвон',
            },
        };
        const out = fieldsOf(makeCtx(legacy), EEventReportEntityType.LEAD);

        const surveyKeys = Object.keys(out).filter(key =>
            /^UF_CRM_OP_(5K|XVOST|PRES|PRESENTATION)_/.test(key),
        );
        expect(new Set(surveyKeys)).toEqual(
            new Set([
                XVOST,
                FIVE_K,
                ...Object.keys(legacy.fiveK).map(uf),
                ...Object.keys(legacy.talk).map(uf),
            ]),
        );
        expect(out[XVOST]).toBe('Сводка фрейма');
        expect(out[FIVE_K]).toBe('Пять К фрейма');
        expect(out[uf('op_5k_criteria')]).toBe('Цена');
    });

    /*
     * Комментарий отчёта при заполненном отчёте о презентации необязателен
     * (решение владельца 01.12). Сервер его и не требовал: проверяет фрейм.
     * Здесь — что пустой комментарий ничего не ломает: анкета пишется,
     * запись «ОП Истории» остаётся осмысленной.
     */
    it('пустой комментарий: анкета пишется, «ОП История» без пустого хвоста', () => {
        const out = fieldsOf(
            makeCtx(REPORT, makePortal(), ''),
            EEventReportEntityType.LEAD,
        );

        expect(out[POST]).toBe('Главный бухгалтер');
        expect(out[XVOST]).toBe(REPORT_SUMMARY);
        const [history] = out[HISTORY] as string[];
        expect(history).toMatch(/Презентация проведена$/);
    });
});

/**
 * Сводку, которую фрейм не прислал, поток собирает ПОВЕРХ сохранённого на
 * карточках клиента: повторный отчёт с пропущенными пунктами не
 * перезаписывает сводку на компании неполной.
 */
describe('Сводка потока объединяется с карточками клиента', () => {
    it('пропущенные пункты берутся с лида; компания получает полную сводку', () => {
        const lead = {
            ID: '42',
            [POST]: 'Главный бухгалтер',
            [PLAN]: 'Отправить КП',
        };
        const out = fieldsOf(
            makeCtx(
                { talk: { op_xvost_desire: 'Не хочу' } },
                makePortal(),
                'Клиент думает',
                { lead },
            ),
            EEventReportEntityType.COMPANY,
        );

        expect(out[XVOST]).toBe(
            [
                'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Главный бухгалтер',
                'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ: Не хочу',
                'ПЛАНЫ ПО КОМПАНИИ: Отправить КП',
            ].join('%0A'),
        );
    });

    it('лида нет: один пункт не затирает сводку компании, а дописывается', () => {
        const company = {
            ID: '7',
            [XVOST]:
                'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Директор\nО ЧЁМ ДОГОВОРИЛИСЬ: Созвон',
        };
        const ctx = new EventReportContext(
            {
                presentation: {
                    isPresentationDone: true,
                    // Пустая сводка от фрейма — «не прислано», не затирание.
                    survey: {
                        xvost: '',
                        talk: { op_pres_company_plan: 'Отправить КП' },
                    },
                },
                currentTask: { eventType: 'presentation', name: 'ООО Ромашка' },
                report: { resultStatus: 'result', description: '' },
            } as never,
            makePortal() as never,
            {
                entityType: 'company',
                entityId: 7,
                lead: null,
                company,
                currentPresDeal: null,
            } as never,
            new Date('2026-12-02T09:00:00.000Z'),
        );
        const out = fieldsOf(ctx, EEventReportEntityType.COMPANY);

        expect(out[XVOST]).toBe(
            [
                'ДОЛЖНОСТЬ СОБЕСЕДНИКА: Директор',
                'О ЧЁМ ДОГОВОРИЛИСЬ: Созвон',
                'ПЛАНЫ ПО КОМПАНИИ: Отправить КП',
            ].join('%0A'),
        );
    });
});
