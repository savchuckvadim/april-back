import { extractCrmIds } from '../../ork-history';
import { ServiceSignal, SignalTaskRow } from '../types/service-signal.type';
import { extractEmails } from './signal-emails.util';
import { findImportance, importanceByPriority } from './signal-importance.util';
import { cleanTitle } from './signal-text.util';

/** «(7921287) Понижение активности пользователя (комплект)». */
const SIGNAL_TITLE = /^\((\d+)\)\s*(\S.*)$/;
/** Комплект — последние скобки названия. */
const COMPLECT = /\s*\([^()]*\)$/;

/** Номер сигнала в начале названия задачи или строки истории. */
export const signalNumber = (title: string): string | null =>
    SIGNAL_TITLE.exec(cleanTitle(title))?.[1] ?? null;

/** Задача → сигнал; `null` — задача без номера в начале названия. */
export const toServiceSignal = (task: SignalTaskRow): ServiceSignal | null => {
    const title = cleanTitle(task.title ?? '');
    const match = SIGNAL_TITLE.exec(title);
    const taskId = Number(task.id);
    if (!match || !taskId || !task.createdDate) return null;

    const links = (task.ufCrmTask || []).map(String);
    const known = findImportance(title);
    return {
        taskId,
        number: match[1],
        title,
        name: match[2].replace(COMPLECT, '') || match[2],
        createdDate: task.createdDate,
        deadline: task.deadline ?? '',
        responsibleId: Number(task.responsibleId ?? 0),
        links,
        companyId: extractCrmIds(links).companyId,
        emails: extractEmails(task.description ?? ''),
        importance: known ?? importanceByPriority(task.priority),
        isNewName: known === null,
    };
};
