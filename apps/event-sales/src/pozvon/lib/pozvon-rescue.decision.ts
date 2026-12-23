import { Dayjs } from 'dayjs';

/** Метка висит дольше — запуск считаем потерянным. */
export const POZVON_RESCUE_RESEND_AFTER_MINUTES = 15;

/**
 * Метка старше — не досылаем: это давний сбой, клиента за это время могли
 * обработать руками. Трое суток, а не одни: подстраховка работает только в
 * рабочее время портала, и упавший в пятницу вечером запуск должен
 * дождаться понедельника (у подстраховки ХО по умолчанию столько же).
 */
export const POZVON_RESCUE_MAX_AGE_HOURS = 72;

/** Почему подстраховка досылает клиента или проходит мимо. */
export type PozvonRescueReason =
    /** Запуск принят и ждёт очереди — не потерян, а медленный. */
    | 'awaiting-queue'
    /** Метка свежая: прозвон, вероятно, прямо сейчас обрабатывается. */
    | 'fresh'
    /** Метка слишком старая: давний сбой, вслепую досылать нельзя. */
    | 'too-old'
    /** Метка не разбирается как дата. */
    | 'unreadable'
    /**
     * По этой метке уже досылали, а она всё висит: запуск не теряется, а
     * падает каждый раз — досылать снова значило бы перезапускать робота
     * каждые 10 минут. Нужен разбор человеком.
     */
    | 'already-resent'
    /** Метка висит, запуск не дошёл — досылаем. */
    | 'stuck';

export interface PozvonRescueVerdict {
    resend: boolean;
    reason: PozvonRescueReason;
}

/**
 * Досылать ли клиента с непустой меткой «поставлен в очередь».
 *
 * Метку ставит БП перед вебхуком, а прозвон стирает её, когда отработал —
 * отправил, перезапустил или пропустил клиента. Висит дольше порога —
 * запуск потерян (вебхук не дошёл, выкладка, сбой записи). Любое сомнение
 * трактуем как «не досылать»: лишняя досылка даёт роботу второй старт,
 * а пропущенная просто ждёт следующего тика.
 */
export const decidePozvonRescue = (input: {
    queuedAt: Dayjs | null;
    awaitingQueue: boolean;
    /** По этой метке подстраховка уже досылала запуск. */
    alreadyResent: boolean;
    now: Dayjs;
}): PozvonRescueVerdict => {
    if (input.awaitingQueue) return { resend: false, reason: 'awaiting-queue' };
    if (!input.queuedAt) return { resend: false, reason: 'unreadable' };
    const resendBefore = input.now.subtract(
        POZVON_RESCUE_RESEND_AFTER_MINUTES,
        'minute',
    );
    if (input.queuedAt.isAfter(resendBefore)) {
        return { resend: false, reason: 'fresh' };
    }
    const notBefore = input.now.subtract(POZVON_RESCUE_MAX_AGE_HOURS, 'hour');
    if (input.queuedAt.isBefore(notBefore)) {
        return { resend: false, reason: 'too-old' };
    }
    if (input.alreadyResent) return { resend: false, reason: 'already-resent' };
    return { resend: true, reason: 'stuck' };
};

/** Пояснение вердикта — в журнал прогона. */
export const POZVON_RESCUE_REASON_TEXT: Record<PozvonRescueReason, string> = {
    'awaiting-queue': 'запуск принят и ждёт очереди — не досылаем',
    fresh: 'метка свежая — прозвон, вероятно, ещё обрабатывается',
    'too-old':
        'метка старше трёх суток — давний сбой, не досылаем (проверьте вручную)',
    unreadable: 'метка не читается как дата — не досылаем',
    'already-resent':
        'по этой метке уже досылали, а она висит — запуск падает каждый раз, нужен разбор',
    stuck: 'метка висит, запуск не дошёл — досылаем',
};
