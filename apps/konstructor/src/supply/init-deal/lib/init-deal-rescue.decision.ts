/**
 * Метка попыток подстраховки по заявке (AppCache, 30 дней).
 *
 * `queuedAt` — отметка «Отправлена в очередь», к которой относятся попытки:
 * робот поставил свежую (заявку закрыли ещё раз) — счёт начинается заново.
 */
export interface InitDealRescueMarker {
    queuedAt: string;
    attempts: number;
    /** ISO-момент последнего перезапуска; null — перезапусков не было. */
    lastAt: string | null;
    /** Холостой ход уже сообщил об этой заявке — второй раз не шлём. */
    dryRunNotified?: boolean;
}

/** Что крон знает о заявке перед решением. */
export interface InitDealRescueCandidate {
    /** «Отправлена в очередь»; null — отметки нет. */
    queuedAt: Date | null;
    /** «Сделка заведена» есть (в заявке, а без поля — в журнале). */
    done: boolean;
    /** Прогон отдал заявку людям (журнал, `manual`). */
    manual: boolean;
    /** Джоба заявки ждёт или выполняется в очереди. */
    awaitingQueue: boolean;
    marker: InitDealRescueMarker | null;
}

/** Пороги прогона — считаются один раз на тик. */
export interface InitDealRescueThresholds {
    now: Date;
    /** Сколько минут после отметки джоба доделывает сама. */
    graceMinutes: number;
    /** Насколько старые отметки ещё рассматриваем. */
    lookbackHours: number;
    maxAttempts: number;
    /** Пауза перед повтором после n-й попытки (минуты), индекс = n − 1. */
    backoffMinutes: readonly number[];
}

export type InitDealRescueReason =
    /** Отметка есть, сделка не заведена — перезапускаем. */
    | 'stuck'
    /** Сделка заведена. */
    | 'done'
    /** Отметки «Отправлена в очередь» нет — заявку в работу не отдавали. */
    | 'no-marker'
    /** Отметка старше окна просмотра — давняя история, не трогаем. */
    | 'too-old'
    /** Отметка свежая — джоба, вероятно, ещё работает. */
    | 'too-fresh'
    /** Прогон отдал заявку людям — ждём их. */
    | 'manual-check'
    /** Джоба заявки стоит в очереди — второй не ставим. */
    | 'awaiting-queue'
    /** Попытки исчерпаны — дальше вручную. */
    | 'attempts-exhausted'
    /** Предыдущая попытка недавно — ждём перед повтором. */
    | 'backoff';

export type InitDealRescueSkip = Exclude<InitDealRescueReason, 'stuck'>;

export type InitDealRescueDecision =
    | { action: 'dispatch'; reason: 'stuck' }
    | { action: 'skip'; reason: InitDealRescueSkip };

/** После третьего перезапуска заявку оставляем людям: падает не просто так. */
export const INIT_DEAL_RESCUE_MAX_ATTEMPTS = 3;

/**
 * Пауза перед повтором: после первого перезапуска — час, после второго —
 * шесть часов (порог как у подстраховки согласований ТМЦ).
 */
export const INIT_DEAL_RESCUE_BACKOFF_MINUTES: readonly number[] = [60, 360];

export const INIT_DEAL_RESCUE_REASON_TEXT: Record<
    InitDealRescueReason,
    string
> = {
    stuck: 'отправлена в очередь, а сделка не заведена — перезапуск',
    done: 'сделка заведена',
    'no-marker': 'нет отметки «Отправлена в очередь»',
    'too-old': 'отметка старше окна просмотра — давний сбой, проверьте вручную',
    'too-fresh': 'отметка свежая — джоба ещё работает',
    'manual-check': 'прогон отдал заявку на ручную проверку',
    'awaiting-queue': 'джоба заявки стоит в очереди',
    'attempts-exhausted': 'три перезапуска не завели сделку — дальше вручную',
    backoff: 'предыдущий перезапуск недавно — ждём перед повтором',
};

const MINUTE_MS = 60_000;

/** Метка относится к текущей отметке «Отправлена в очередь»? */
const markerFor = (
    marker: InitDealRescueMarker | null,
    queuedAt: Date,
): InitDealRescueMarker | null => {
    if (!marker) return null;
    const markerQueued = Date.parse(marker.queuedAt);
    return Number.isFinite(markerQueued) && markerQueued === queuedAt.getTime()
        ? marker
        : null;
};

/**
 * Решение по одной заявке. Порядок — от дешёвого к дорогому: поля заявки
 * крон читает списком, журнал и очередь — по одной заявке, поэтому сервис
 * сначала спрашивает решение без них (`manual`/`awaitingQueue` = false,
 * `marker` = null) и дочитывает только для «dispatch».
 */
export function decideInitDealRescue(
    candidate: InitDealRescueCandidate,
    thresholds: InitDealRescueThresholds,
): InitDealRescueDecision {
    const skip = (reason: InitDealRescueSkip): InitDealRescueDecision => ({
        action: 'skip',
        reason,
    });
    if (candidate.done) return skip('done');
    const queuedAt = candidate.queuedAt;
    if (!queuedAt) return skip('no-marker');

    const now = thresholds.now.getTime();
    if (queuedAt.getTime() < now - thresholds.lookbackHours * 60 * MINUTE_MS) {
        return skip('too-old');
    }
    if (queuedAt.getTime() > now - thresholds.graceMinutes * MINUTE_MS) {
        return skip('too-fresh');
    }
    if (candidate.manual) return skip('manual-check');
    if (candidate.awaitingQueue) return skip('awaiting-queue');

    const marker = markerFor(candidate.marker, queuedAt);
    if (marker && marker.attempts > 0) {
        if (marker.attempts >= thresholds.maxAttempts) {
            return skip('attempts-exhausted');
        }
        const ladder = thresholds.backoffMinutes;
        const wait = ladder[Math.min(marker.attempts, ladder.length) - 1] ?? 0;
        const lastAt = marker.lastAt ? Date.parse(marker.lastAt) : NaN;
        if (Number.isFinite(lastAt) && now - lastAt < wait * MINUTE_MS) {
            return skip('backoff');
        }
    }
    return { action: 'dispatch', reason: 'stuck' };
}

/** Следующая метка после перезапуска (или холостого хода). */
export function nextInitDealRescueMarker(
    previous: InitDealRescueMarker | null,
    queuedAt: Date,
    now: Date,
    dryRun: boolean,
): InitDealRescueMarker {
    const current = markerFor(previous, queuedAt);
    const base: InitDealRescueMarker = current ?? {
        queuedAt: queuedAt.toISOString(),
        attempts: 0,
        lastAt: null,
    };
    if (dryRun) return { ...base, dryRunNotified: true };
    return {
        ...base,
        attempts: base.attempts + 1,
        lastAt: now.toISOString(),
    };
}

/** Холостой ход уже сообщал об этой отметке. */
export const isDryRunNotified = (
    marker: InitDealRescueMarker | null,
    queuedAt: Date,
): boolean => Boolean(markerFor(marker, queuedAt)?.dryRunNotified);
