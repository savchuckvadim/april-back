/**
 * Строка `tasks.task.list` (ответ camelCase, select дайджеста) → кандидат
 * дня; событие `tasks.task.history.list` → событие линии. Чистые функции.
 */
import {
    isKpiTaskClosedStatus,
    type KpiTaskFactRow,
} from '@lib/kpi-task-store';
import { parseBitrixField, type ETimeZone } from '@lib/shared/lib/date';
import { reportTaskRowOf } from '../../report';
import {
    DIGEST_TASK_HISTORY_FIELDS,
    type DigestTaskCandidate,
    type DigestTaskHistoryEvent,
    type DigestTaskHistoryField,
} from '../types/digest-tasks.type';

const momentOf = (raw: unknown, timezone: ETimeZone): number | null => {
    const parsed = parseBitrixField(raw, timezone);
    return parsed ? parsed.valueOf() : null;
};

const textOf = (raw: unknown): string =>
    typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';

/** Сырые привязки UF_CRM_TASK (непустые строки как есть). */
const crmOf = (raw: unknown): string[] =>
    Array.isArray(raw)
        ? raw.filter(
              (value): value is string =>
                  typeof value === 'string' && value.trim().length > 0,
          )
        : [];

/**
 * Кандидат дня; без id — null. Срок, закрытие и статус — общим правилом
 * отчёта (`reportTaskRowOf`: настоящий статус, «ждёт контроля» — закрыта).
 * Закрыта без даты закрытия — моментом закрытия считается последнее
 * изменение (иначе задачу нельзя отнести ни к одному дню); у открытой
 * (переоткрытой) задачи дата закрытия не берётся, даже если осталась.
 */
export function digestTaskCandidateOf(
    row: Readonly<Record<string, unknown>>,
    responsibleId: number,
    timezone: ETimeZone,
): DigestTaskCandidate | null {
    const base = reportTaskRowOf(row, timezone);
    if (!base) return null;
    const changedAt = momentOf(
        row['changedDate'] ?? row['CHANGED_DATE'],
        timezone,
    );
    return {
        id: base.id,
        responsibleId,
        title: textOf(row['title'] ?? row['TITLE']).trim(),
        createdAt: momentOf(
            row['createdDate'] ?? row['CREATED_DATE'],
            timezone,
        ),
        changedAt,
        deadlineAt: base.deadlineAt,
        closedAt: base.closed ? (base.closedAt ?? changedAt) : null,
        closed: base.closed,
        crm: crmOf(row['ufCrmTask'] ?? row['UF_CRM_TASK']),
    };
}

/** Название и привязки CRM задачи (список за числом из базы). */
export interface DigestTaskText {
    title: string;
    crm: string[];
}

/** Строка `tasks.task.list` (select ID, TITLE, UF_CRM_TASK) → номер и тексты; без id — null. */
export function digestTaskTextOf(
    row: Readonly<Record<string, unknown>>,
): { id: number; text: DigestTaskText } | null {
    const id = Number(row['id'] ?? row['ID'] ?? 0);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    return {
        id,
        text: {
            title: textOf(row['title'] ?? row['TITLE']).trim(),
            crm: crmOf(row['ufCrmTask'] ?? row['UF_CRM_TASK']),
        },
    };
}

/**
 * Строка хранилища задач → кандидат дня тем же правилом, что строка
 * Битрикса (`digestTaskCandidateOf`): закрыта без даты закрытия — момент
 * последнего изменения, у открытой даты закрытия нет. Названий и привязок
 * CRM в базе нет (тексты клиента не храним): title — '', crm — пусто.
 */
export function digestTaskCandidateOfFact(
    row: KpiTaskFactRow,
): DigestTaskCandidate {
    const closed = isKpiTaskClosedStatus(row.status);
    const changedAt = row.changedAt?.getTime() ?? null;
    return {
        id: row.taskId,
        responsibleId: row.responsibleId ?? 0,
        title: '',
        createdAt: row.createdAt?.getTime() ?? null,
        changedAt,
        deadlineAt: row.deadlineAt?.getTime() ?? null,
        closedAt: closed ? (row.closedAt?.getTime() ?? changedAt) : null,
        closed,
        crm: [],
    };
}

const isHistoryField = (value: string): value is DigestTaskHistoryField =>
    (DIGEST_TASK_HISTORY_FIELDS as readonly string[]).includes(value);

const valueText = (raw: unknown): string | null => {
    const text = textOf(raw).trim();
    return text ? text : null;
};

/**
 * Событие истории → событие линии; не срок и не статус, без момента —
 * null (такие события не храним).
 */
export function digestTaskHistoryEventOf(
    raw: unknown,
): DigestTaskHistoryEvent | null {
    if (!raw || typeof raw !== 'object') return null;
    const entry = raw as Record<string, unknown>;
    const field = textOf(entry['field']).trim();
    if (!isHistoryField(field)) return null;
    const at = Date.parse(textOf(entry['createdDate']));
    if (!Number.isFinite(at)) return null;
    const value =
        entry['value'] && typeof entry['value'] === 'object'
            ? (entry['value'] as Record<string, unknown>)
            : {};
    const id = Number(entry['id']);
    return {
        id: Number.isFinite(id) && id > 0 ? id : null,
        at,
        field,
        from: valueText(value['from']),
        to: valueText(value['to']),
    };
}

/** События одной страницы ответа `{ list: [...] }` (только срок и статус). */
export function digestTaskHistoryEventsOf(
    raw: unknown,
): DigestTaskHistoryEvent[] {
    const list = (raw as { list?: unknown } | null)?.list;
    if (!Array.isArray(list)) return [];
    return list.flatMap(entry => {
        const event = digestTaskHistoryEventOf(entry);
        return event ? [event] : [];
    });
}
