import {
    EVENT_REPORT_FAILURE_STAGE,
    EventReportFailureStage,
} from '@lib/event-report-flow';

/**
 * Шаг ядра отчёта, на котором Битрикс не выполнил пачку: чтение карточек
 * (ничего не записано) или основная пачка записи (часть могла сохраниться).
 * Тот же набор пишет журнал отчёта — им различает сбои админка.
 */
export const EVENT_REPORT_BITRIX_STAGE = EVENT_REPORT_FAILURE_STAGE;

export type EventReportBitrixStage = EventReportFailureStage;

/**
 * Тексты менеджеру — без кодов и технических подробностей, с действием.
 *
 * У записи нет обещания «ничего не записано»: HTTP 500 на пачку не значит,
 * что Битрикс не успел выполнить её начало (закрыть задачу, создать
 * сделку). Поэтому — «проверьте и отправьте, если отчёта нет»: повтор
 * поверх частично записанного отчёта задвоил бы записи.
 */
export const EVENT_REPORT_BITRIX_MESSAGE: Readonly<
    Record<EventReportBitrixStage, string>
> = {
    read: 'Битрикс не ответил — отчёт не записан. Отправьте отчёт ещё раз через минуту.',
    write:
        'Битрикс не подтвердил запись отчёта — часть могла сохраниться. ' +
        'Проверьте задачу и карточку клиента: если отчёта там нет, отправьте его ещё раз.',
};

const STAGE_LABEL: Readonly<Record<EventReportBitrixStage, string>> = {
    read: 'чтение карточек перед записью',
    write: 'основную пачку записи',
};

/**
 * Битрикс не выполнил пачку ядра отчёта. `message` — технический текст для
 * журнала, `userMessage` — что увидит менеджер.
 */
export class EventReportBitrixError extends Error {
    readonly userMessage: string;

    constructor(
        readonly stage: EventReportBitrixStage,
        readonly reason: unknown,
    ) {
        super(
            `Отчёт: Битрикс не выполнил ${STAGE_LABEL[stage]} — ${
                reason instanceof Error ? reason.message : String(reason)
            }`,
        );
        this.name = 'EventReportBitrixError';
        this.userMessage = EVENT_REPORT_BITRIX_MESSAGE[stage];
    }
}

/** Упавший отчёт: что показать менеджеру и что записать в журнал. */
export interface EventFlowFailureText {
    /** Экран менеджера (`error` операции, событие `…:error`). */
    readonly screen: string;
    /** Журнал: технический текст как есть. */
    readonly journal: string;
    /** Шаг ядра, где Битрикс не выполнил пачку; null — сбой не Битрикса на ядре. */
    readonly stage: EventReportBitrixStage | null;
}

/**
 * Сбой Битрикса на ядре — человеческий текст на экран; прочие ошибки
 * потока — как раньше, их текст уже адресован менеджеру или разработчику.
 */
export const describeEventFlowFailure = (
    error: unknown,
): EventFlowFailureText => {
    const journal = error instanceof Error ? error.message : String(error);
    const bitrix = error instanceof EventReportBitrixError ? error : null;
    return {
        screen: bitrix ? bitrix.userMessage : journal,
        journal,
        stage: bitrix ? bitrix.stage : null,
    };
};
