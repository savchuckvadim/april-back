/**
 * Замок «по этому делу отчёт уже принят» (см. EventFlowSubject): пока
 * отчёт ждёт в очереди и выполняется. С запасом на перекладки очереди
 * портала (до 7,5 минуты) и сам отчёт.
 */
export const EVENT_FLOW_SUBJECT_CLAIM_TTL_SECONDS = 30 * 60;

/**
 * И сколько замок живёт после выполнения: второй такой же отчёт в эти
 * минуты — повторная отправка, а не новая работа.
 */
export const EVENT_FLOW_SUBJECT_DONE_TTL_SECONDS = 10 * 60;

/** Чем закончился отчёт для замка дела: выполнен — замок живёт, упал — снят. */
export const EVENT_FLOW_SETTLE = {
    done: 'done',
    failed: 'failed',
} as const;

export type EventFlowSettle =
    (typeof EVENT_FLOW_SETTLE)[keyof typeof EVENT_FLOW_SETTLE];
