import { Dayjs } from 'dayjs';
import {
    isXoDispatchPending,
    XoDispatchMarkers,
} from '../../shared/xo-dispatch/xo-dispatch-marker.model';

export type TmcColdRescueReason =
    /** Запуск не дошёл или упал — досылаем. */
    | 'stuck'
    /** Запуск принят и стоит в нашей очереди: он медленный, а не потерянный. */
    | 'awaiting-queue'
    | 'delivered'
    | 'fresh'
    /** Давний сбой: клиента могли обзвонить вручную. */
    | 'too-old'
    /** Досылали, сколько разрешено, — запуск падает каждый раз. */
    | 'exhausted';

export interface TmcColdRescueInput {
    markers: XoDispatchMarkers;
    awaitingQueue: boolean;
    /** Сколько раз этот запуск уже досылали. */
    attempts: number;
    maxAttempts: number;
    /** Метка новее — запуск, вероятно, ещё обрабатывается. */
    resendBefore: Dayjs;
    /** Метка старше — не досылаем. */
    notBefore: Dayjs;
}

/** Досылать ли обзвон ТМЦ. Любое сомнение — не досылать. */
export const decideTmcColdRescue = (
    input: TmcColdRescueInput,
): TmcColdRescueReason => {
    const { markers } = input;
    if (input.awaitingQueue) return 'awaiting-queue';
    if (!markers.queuedAt || !isXoDispatchPending(markers)) return 'delivered';
    if (markers.queuedAt.isAfter(input.resendBefore)) return 'fresh';
    if (markers.queuedAt.isBefore(input.notBefore)) return 'too-old';
    return input.attempts >= input.maxAttempts ? 'exhausted' : 'stuck';
};

/** О таких запусках сообщаем в Telegram: сами они уже не поправятся. */
export const TMC_COLD_ALERT_TEXT: Partial<Record<TmcColdRescueReason, string>> =
    {
        'too-old': 'запуск давний, не досылаем',
        exhausted: 'досылали несколько раз, запуск не проходит',
    };
