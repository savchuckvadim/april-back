import type { MethodologyFacts } from './methodology-condition';
import { statusUnderConnectionLost } from './methodology-connection-lost';
import {
    withFactsConfirmation,
    withFactsConflict,
} from './methodology-facts-conflict';
import { withFactsDecision } from './methodology-facts-decision';
import type {
    CheckpointResult,
    MethodologyPassRaw,
} from './methodology-result.types';
import {
    CHECKPOINT_KIND_DEFAULT,
    CHECKPOINT_SUBJECT_DEFAULT,
    checkpointGroupOf,
    checkpointKindOf,
    checkpointSubjectOf,
    checkpointsForType,
    type CheckpointStatus,
    type Methodology,
    type MethodologyCheckpoint,
} from './methodology.types';
import {
    orderedDisputeReasons,
    type CheckpointDisputes,
} from './methodology-verify.types';

/**
 * Пункты методики по ответу модели — первый шаг расчёта пунктов, до
 * взаимоисключения, применимости и правил кода. Вынесено из
 * methodology-checkpoints по лимиту файла: по этим же пунктам проверка
 * вердиктов ищет спорные (порядок расчёта: ответы модели → проверка цитат →
 * взаимоисключение → применимость → правила). Чистые функции.
 */

/** Текст без пробелов по краям; пусто — null. */
export const cleanText = (value: string | null | undefined): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/**
 * Вид пункта и чьи слова — в итог пункта, только когда они не по
 * умолчанию: итог прежних методик не меняется ни на поле.
 */
export function kindFieldsOf(
    checkpoint: MethodologyCheckpoint,
): Pick<CheckpointResult, 'kind' | 'subject'> {
    const kind = checkpointKindOf(checkpoint);
    const subject = checkpointSubjectOf(checkpoint);
    return {
        ...(kind !== CHECKPOINT_KIND_DEFAULT ? { kind } : {}),
        ...(subject !== CHECKPOINT_SUBJECT_DEFAULT ? { subject } : {}),
    };
}

/**
 * Статус ответа модели. Пункт, который модель не вернула, — «не применимо»:
 * менеджера нельзя штрафовать за сбой модели. Ошибка «была» без цитаты —
 * тоже «не применимо» (правка ревью 02.12.2026): обвинение без цитаты не
 * считается и не срезает оценку.
 */
function modelStatusOf(
    checkpoint: MethodologyCheckpoint,
    raw: MethodologyPassRaw['checkpoints'][number] | undefined,
    quote: string | null,
): CheckpointStatus {
    const status = raw?.status ?? 'not_applicable';
    return checkpointKindOf(checkpoint) === 'error' &&
        status === 'done' &&
        quote === null
        ? 'not_applicable'
        : status;
}

/**
 * Признаки сведённого ответа (голосование): неустойчивость и голоса —
 * только когда они есть в ответе прохода.
 */
function voteFieldsOf(
    raw: MethodologyPassRaw['checkpoints'][number] | undefined,
): Pick<CheckpointResult, 'unstable' | 'votes'> {
    return {
        ...(raw?.unstable === true ? { unstable: true as const } : {}),
        ...(raw?.votes !== undefined ? { votes: { ...raw.votes } } : {}),
    };
}

function fromModel(
    checkpoint: MethodologyCheckpoint,
    pass: MethodologyPassRaw | null,
    connectionLost: boolean,
): CheckpointResult {
    const raw = pass?.checkpoints.find(item => item.code === checkpoint.code);
    const quote = cleanText(raw?.quote);
    // Группа пункта не проверена (её запрос не удался) — не «не относится к
    // звонку», а «не проверено из-за сбоя».
    const unchecked =
        raw === undefined &&
        (pass?.groupsUnchecked ?? []).includes(checkpointGroupOf(checkpoint));
    return {
        code: checkpoint.code,
        title: checkpoint.title,
        // Винящий статус пункта о завершении разговора при обрыве связи не
        // засчитывается (у ошибки — «была», у проверки — «пропущен»).
        status: statusUnderConnectionLost(
            modelStatusOf(checkpoint, raw, quote),
            checkpoint.ending === true,
            connectionLost,
            checkpointKindOf(checkpoint),
        ),
        mandatory: checkpoint.mandatory,
        source: 'model',
        quote,
        // Секундам модели не верим (01.12.2026: [05:41] → 5, [11:33] → 1133):
        // время ставит код по цитате в расшифровке при приёме разбора
        // (placeCheckpointTimes, methodology-checkpoint-times).
        startSec: null,
        endSec: null,
        ...kindFieldsOf(checkpoint),
        ...(unchecked ? { unchecked: true as const } : {}),
        ...voteFieldsOf(raw),
    };
}

/**
 * Пометка «спорно» — только у «выполнен» с причинами проверки; без причин
 * пункт не меняется ни на поле.
 */
function withDispute(
    result: CheckpointResult,
    disputes: CheckpointDisputes | undefined,
): CheckpointResult {
    const reasons = orderedDisputeReasons(disputes?.[result.code] ?? []);
    if (result.status !== 'done' || reasons.length === 0) return result;
    return { ...result, disputed: true, disputeReasons: reasons };
}

/**
 * Пункты типа звонка, которые оценивает модель (без правила кода), по
 * ответу прохода в порядке конфига: статус с поправкой на обрыв связи,
 * (`disputes`) пометка «спорно» проверки цитат, затем (`facts`) снятие
 * спора «цитата не доказывает пункт» выполненными `confirm`, решение спора
 * фактами у пункта с `facts.decide` (methodology-facts-decision) и сверка с
 * фактами разбора — поле `facts` пункта, причина facts_conflict
 * (methodology-facts-conflict). Без `facts` ни снятия, ни решения, ни
 * сверки нет: так пункты берёт проверка цитат, ей нужны только «выполнен»
 * (споров она сюда не передаёт). Взаимоисключение, применимость и правила
 * идут после — в evaluateCheckpoints.
 */
export function modelCheckpointResults(
    methodology: Methodology,
    callType: string | null,
    pass: MethodologyPassRaw | null,
    connectionLost: boolean,
    disputes?: CheckpointDisputes,
    facts?: MethodologyFacts,
): CheckpointResult[] {
    return checkpointsForType(methodology, callType)
        .filter(checkpoint => checkpoint.rule === undefined)
        .map(checkpoint =>
            withFactsConflict(
                withFactsDecision(
                    withFactsConfirmation(
                        withDispute(
                            fromModel(checkpoint, pass, connectionLost),
                            disputes,
                        ),
                        checkpoint,
                        facts,
                    ),
                    checkpoint,
                    facts,
                    { connectionLost },
                ),
                checkpoint,
                facts,
            ),
        );
}

/**
 * Пункты, которые модель вернула в ответе прохода (при голосовании — хотя
 * бы одна попытка). Остальные «не применимо» из-за сбоя модели — их не
 * штрафует и условие применимости «обязателен».
 */
export const answeredCodesOf = (
    pass: MethodologyPassRaw | null,
): ReadonlySet<string> =>
    new Set((pass?.checkpoints ?? []).map(item => item.code));
