import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import { ETimeZone } from '@lib/shared/lib/date';

/**
 * Живой случай garantservisvoronezh 30.11.2026 (задание 07.12.2026):
 * записи «ОП История» по клиенту и сам звонок 30.11 09:26 (часы портала).
 * Даты записей — русским форматом, как их отдаёт список (часы портала);
 * момент звонка — абсолютный, со смещением Москвы: сравнения от пояса
 * машины не зависят (сервер на проде в UTC, машина разработчика — нет).
 */

/** Пояс портала случая — Москва. */
export const PORTAL_TZ = ETimeZone.EUROPE_MOSCOW;

export const CALL_AT = new Date('2026-11-30T09:26:00+03:00');

export const REPORT_COMMENT =
    'она для себя дома хочет прогу… Озвучила Юрист 3/6/12+1… предложила доступ… про Искру рассказала, созвон в среду четверг… Дала доступ Мастер на 7 дней';

interface RecordInput {
    id: string;
    at: string;
    type: [string, string];
    action: [string, string];
    name?: string;
    comment?: string;
    planDate?: string;
    responsibleId?: string | null;
}

export function listRecord(input: RecordInput): SalesListRecord {
    return {
        id: input.id,
        listCode: 'sales_history',
        name: input.name ?? '',
        createdAt: input.at,
        eventDate: input.at,
        eventTypeCode: input.type[0],
        eventTypeName: input.type[1],
        eventActionCode: input.action[0],
        eventActionName: input.action[1],
        responsibleId: input.responsibleId ?? '17',
        crmRefs: ['D_100'],
        fields: input.comment
            ? [
                  {
                      code: 'manager_comment',
                      name: 'Комментарий',
                      value: input.comment,
                  },
              ]
            : [],
        ...(input.planDate ? { planDate: input.planDate } : {}),
    };
}

const SITE: [string, string] = ['site', 'Заявка с сайта'];
const XO: [string, string] = ['xo', 'Холодный звонок'];
const CALL: [string, string] = ['call', 'Звонок'];
const PLAN: [string, string] = ['plan', 'Запланирован'];
const DONE: [string, string] = ['done', 'Состоялся'];

/** Записи случая: заявка, вечерний план, отчёт, план следом, отчёт о КП. */
export const CASE_RECORDS: SalesListRecord[] = [
    listRecord({
        id: '1',
        at: '27.11.2026 20:51:00',
        type: SITE,
        action: PLAN,
        name: 'Холодный обзвон. Заявка.',
    }),
    listRecord({
        id: '2',
        at: '29.11.2026 21:56:00',
        type: XO,
        action: PLAN,
        name: 'Холодный обзвон новые лиды',
    }),
    listRecord({
        id: '3',
        at: '30.11.2026 09:52:53',
        type: XO,
        action: DONE,
        name: 'Холодный обзвон новые лиды',
        comment: REPORT_COMMENT,
    }),
    listRecord({
        id: '4',
        at: '30.11.2026 09:52:54',
        type: CALL,
        action: PLAN,
        name: 'кп',
        comment: REPORT_COMMENT,
        planDate: '03.12.2026 10:00:00',
    }),
    listRecord({
        id: '5',
        at: '30.11.2026 12:24:00',
        type: CALL,
        action: DONE,
        name: 'кп',
        comment: 'отправила кп Юрист 3/6/12+1, Мастер по новой акции',
    }),
];

export const PRESENTATION_DONE: [string, string] = [
    'presentation',
    'Презентация',
];
export const DONE_ACTION: [string, string] = DONE;
export const PLAN_ACTION: [string, string] = PLAN;
export const CALL_TYPE: [string, string] = CALL;
