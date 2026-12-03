import type { PresentationFlowJobKind } from '../dto/presentation-flow-job.dto';

/**
 * WS-события сайд-очереди презентаций.
 *
 * Доставка — ТОЧЕЧНО в socketId клиента, поставившего отчёт (тот же
 * механизм, что EVENT_FLOW_WS_EVENTS и ZPR_FLOW_WS_EVENTS): никаких комнат
 * и никакой адресации по userId — id юзера уникален только в рамках
 * портала, и общий канал утёк бы между порталами.
 */
export const PRESENTATION_FLOW_WS_EVENTS = {
    DONE: 'presentation-flow:done',
} as const;

/** Сколько записей держит накопительная лента комментариев элемента. */
export const PRES_COMMENTS_LIMIT = 50;

/**
 * Что сделал джоб:
 *  - `created` — создан элемент под план;
 *  - `closed` — открытый элемент закрыт исходом (проведена/не состоялась/отказ);
 *  - `moved` — открытый элемент уехал в «Перенос» и остался живым;
 *  - `spontaneous` — плана не было, факт зафиксирован сразу закрытым;
 *  - `skipped` — смарт не установлен (self-gate) либо закрывать нечего.
 */
export const PRESENTATION_FLOW_ACTIONS = [
    'created',
    'closed',
    'moved',
    'spontaneous',
    'skipped',
    /** Заявка ТМЦ: элемент создан в «Заявка». */
    'requested',
    /** План презентации продвинул ждущую заявку ТМЦ в «Запланирована». */
    'promoted',
] as const;

export type PresentationFlowAction = (typeof PRESENTATION_FLOW_ACTIONS)[number];

export interface PresentationFlowResult {
    action: PresentationFlowAction;
    elementId: number | null;
}

/** Payload события DONE — фронту хватает, чтобы перечитать презентации. */
export interface PresentationFlowDonePayload extends PresentationFlowResult {
    domain: string;
    operationId?: string;
    kind: PresentationFlowJobKind;
}
