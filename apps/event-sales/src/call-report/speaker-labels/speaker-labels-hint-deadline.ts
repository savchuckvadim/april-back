import { Logger } from '@nestjs/common';
import type { SpeakerLabelsHint } from '../contracts/call-speaker-labels-hint.contract';
import { SPEAKER_LABELS_HINT_DEADLINE_MS } from './speaker-labels.const';

/**
 * Подсказка «кто в разговоре» в пределах своего срока. Поставщик не ответил
 * за SPEAKER_LABELS_HINT_DEADLINE_MS — null и одна строка warn без личных
 * данных: разметка идёт без подсказки. Поставщик упал — null молча (свою
 * причину он пишет в журнал сам).
 *
 * Не успевший запрос не ждём и не отменяем: он может закончиться позже
 * (имя тогда ляжет в кэш для следующих звонков). Его отказ погашен заранее
 * (.catch; к тому же на него подписан Promise.race) и процесс
 * необработанным отказом не роняет.
 */

const logger = new Logger('SpeakerLabelsHint');

/** Метка «срок вышел» — отличима от любого ответа поставщика. */
const TIMED_OUT = Symbol('speaker-labels-hint-timed-out');

export async function speakerLabelsHintWithin(
    hintOf: () => Promise<SpeakerLabelsHint | null>,
    domain: string,
    deadlineMs: number = SPEAKER_LABELS_HINT_DEADLINE_MS,
): Promise<SpeakerLabelsHint | null> {
    const request = Promise.resolve()
        .then(hintOf)
        .catch((): null => null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<typeof TIMED_OUT>(resolve => {
        timer = setTimeout(() => resolve(TIMED_OUT), deadlineMs);
    });
    const winner = await Promise.race([request, timeout]).finally(() =>
        clearTimeout(timer),
    );
    if (winner !== TIMED_OUT) return winner;
    logger.warn(
        `Подсказка разметки говорящих (${domain}): имя менеджера не получено за ${Math.round(deadlineMs / 1000)} с — разметка без подсказки`,
    );

    return null;
}
