import {
    EnumEventFlowStatus,
    EventFlowOperationDto,
} from '../status/event-flow-operation.dto';

/**
 * Предмет отчёта — то, по чему второй такой же отчёт подряд был бы дублем
 * (как он выводится из отчёта — `eventFlowSubjectOf` в event-sales):
 *
 *  - `task` — отчёт закрывает дело: второй отчёт, закрывающий то же дело, —
 *    дубль всегда;
 *  - `outcome` — итог без дела (кнопки «Продажа» / «Отказ»): дубль — тот же
 *    итог по той же сделке (компании, лиду).
 *
 * Предмет хранится и в журнале отчёта: «Повторить» из админки занимает
 * дело тем же ключом, не разбирая отчёт заново.
 */
export const EVENT_FLOW_SUBJECT_KIND = {
    task: 'task',
    outcome: 'outcome',
} as const;

export type EventFlowSubjectKind =
    (typeof EVENT_FLOW_SUBJECT_KIND)[keyof typeof EVENT_FLOW_SUBJECT_KIND];

export interface EventFlowSubject {
    kind: EventFlowSubjectKind;
    /** Часть ключа замка: `task:769671`, `outcome:deal:27537:fail`. */
    key: string;
    /** Итог словами — для текста отказа («Отказ», «Продажа»); только у `outcome`. */
    outcomeName?: string;
}

/** «только что» / «3 мин назад» — от момента, когда первый отчёт приняли. */
const agoText = (fromIso: string | null, now: Date): string => {
    const from = fromIso ? Date.parse(fromIso) : NaN;
    if (!Number.isFinite(from)) return 'недавно';
    const minutes = Math.floor((now.getTime() - from) / 60_000);
    return minutes < 1 ? 'только что' : `${minutes} мин назад`;
};

/**
 * Текст отказа для менеджера — его покажет экран отправки. Без кодов и
 * без «повторите»: второй отчёт не нужен, первый уже принят.
 */
export const duplicateReportMessage = (
    subject: EventFlowSubject,
    holder: Pick<EventFlowOperationDto, 'status' | 'queuedAt' | 'finishedAt'>,
    now: Date,
): string => {
    const isDone = holder.status === EnumEventFlowStatus.DONE;
    if (subject.kind === EVENT_FLOW_SUBJECT_KIND.task) {
        return isDone
            ? `Отчёт по этому делу уже принят ${agoText(holder.finishedAt ?? holder.queuedAt, now)}. ` +
                  'Второй не записан — обновите список событий'
            : 'Отчёт по этому делу уже отправляется — дождитесь, список ' +
                  'обновится сам. Второй не записан';
    }
    const name = subject.outcomeName ? `«${subject.outcomeName}»` : 'Итог';
    return isDone
        ? `${name} по этому клиенту уже записан ${agoText(holder.finishedAt ?? holder.queuedAt, now)}. ` +
              'Второй раз не записываем'
        : `${name} по этому клиенту уже отправляется — дождитесь. Второй ` +
              'раз не записываем';
};
