import type { MethodologyFacts } from './methodology-condition';
import { statusUnderConnectionLost } from './methodology-connection-lost';
import { factsListHolds } from './methodology-facts-conflict';
import type { CheckpointResult } from './methodology-result.types';
import {
    checkpointKindOf,
    type MethodologyCheckpoint,
} from './methodology.types';

/**
 * Спор вердикта модели с фактами разбора решают факты (`facts.decide`
 * пункта, 14.12.2026, garantservisvoronezh). Звонок 6527: клиент от показа
 * отказался, договорились о звонке после КП в 15:00 — модель в трёх
 * попытках из трёх ставит «Назначил демонстрацию» — «выполнен» по реплике
 * «в пятнадцать позвоню», правка подсказки её не переубедила; факты того же
 * разбора — «показа не было, следующий шаг — созвон». За декабрь спор этого
 * пункта с фактами был трижды (5813, 6245, 6527), и все три раза правы
 * были факты. Без `decide` такой пункт «спорно» и цель «не определена»; с
 * `decide` статус ставится по фактам, и цель считается обычным порядком.
 *
 * Идёт после проверки цитат и снятия спора фактами, до сверки
 * (withFactsConflict): решённый пункт с фактами уже не спорит. Дальше —
 * взаимоисключение, применимость и правила, как у любого ответа модели.
 * Чистые функции.
 */

/** Статус, который однозначно следует из фактов; null — факты не решают. */
export type FactsVerdict = 'done' | 'missed' | null;

/**
 * Вердикт фактов по пункту: сработал только `deny` — «пропущен», только
 * `confirm` — «выполнен». Ни один список не сработал (факт неизвестен или
 * условие не выполнено) или сработали оба (списки конфига противоречат друг
 * другу) — решения нет.
 */
export function factsVerdict(
    checkpoint: Pick<MethodologyCheckpoint, 'facts'>,
    facts: MethodologyFacts,
): FactsVerdict {
    const denied = factsListHolds(checkpoint.facts?.deny, facts);
    const confirmed = factsListHolds(checkpoint.facts?.confirm, facts);
    if (denied === confirmed) return null;
    return denied ? 'missed' : 'done';
}

/** Что решению известно о пункте и звонке сверх фактов. */
export interface FactsDecisionContext {
    /** В разборе отмечен обрыв связи. */
    connectionLost: boolean;
}

/** Вердикт модели неизвестен: спорный или неустойчивый (сбой — не сюда). */
const isDoubted = (result: CheckpointResult): boolean =>
    result.disputed === true || result.unstable === true;

/**
 * Пункт со статусом по фактам. Решение принимается, только когда у пункта
 * включён `facts.decide`, пункт проверен (не сбой запроса), модель ответила
 * «выполнен» или «пропущен» и факты дают однозначный вердикт. «Не
 * применимо» модели факты не трогают: применимость решают условия
 * `applicable`.
 *
 * - Вердикт фактов совпал с известным ответом модели — тот же объект.
 * - Совпал, но ответ модели был спорным или неустойчивым — спор и
 *   неустойчивость снимаются; у «выполнен» с недостоверной цитатой (спор
 *   не только «цитата не доказывает пункт» — его раньше снимает
 *   withFactsConfirmation) цитата убирается.
 * - Разошёлся — статус по фактам, спор и неустойчивость снимаются. Был
 *   «пропущен», стал «выполнен» — цитата убирается: реплика, которой модель
 *   объясняла пропуск, выполнение не доказывает. Был «выполнен», стал
 *   «пропущен» — цитата остаётся: видно, какую реплику модель приняла за
 *   выполнение. «Пропущен» у пункта о конце разговора при обрыве связи не
 *   винит — «не применимо», как у ответа модели.
 *
 * Во всех случаях, где решили факты, — пометка `factsDecided`.
 */
export function withFactsDecision(
    result: CheckpointResult,
    checkpoint: Pick<MethodologyCheckpoint, 'facts' | 'ending' | 'kind'>,
    facts: MethodologyFacts | undefined,
    context: FactsDecisionContext,
): CheckpointResult {
    if (facts === undefined || checkpoint.facts?.decide !== true) return result;
    if (result.unchecked === true) return result;
    if (result.status !== 'done' && result.status !== 'missed') return result;
    const verdict = factsVerdict(checkpoint, facts);
    if (verdict === null) return result;
    const flipped = verdict !== result.status;
    if (!flipped && !isDoubted(result)) return result;

    const decided: CheckpointResult = {
        ...result,
        status:
            verdict === 'missed'
                ? statusUnderConnectionLost(
                      verdict,
                      checkpoint.ending === true,
                      context.connectionLost,
                      checkpointKindOf(checkpoint),
                  )
                : verdict,
        factsDecided: true,
    };
    const quoteUnreliable =
        verdict === 'done' && (flipped || result.disputed === true);
    if (quoteUnreliable) {
        decided.quote = null;
        decided.startSec = null;
        decided.endSec = null;
    }
    delete decided.disputed;
    delete decided.disputeReasons;
    delete decided.unstable;
    return decided;
}
