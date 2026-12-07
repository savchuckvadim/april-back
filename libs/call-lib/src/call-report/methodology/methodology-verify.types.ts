/**
 * Проверка вердиктов методики (02.12.2026): два одинаковых прогона тех же
 * 240 пунктов на 6 звонках разошлись в 20 % вердиктов, а треть пунктов
 * «выяснил …» стояла выполненной с цитатой, которая пункт не доказывает
 * (о другом или слова другой стороны). Решение владельца: пункт с
 * ненадёжным вердиктом показывается «спорно», а не как факт.
 *
 * Проверка включается конфигом (`verify`); без него разбор прежний до
 * байта. Спорным по цитате бывает только пункт со статусом done (у
 * пункта-ошибки — «ошибка была»), по фактам разбора (facts_conflict) — и
 * «выполнен», и «пропущен»: сырой статус хранится, но такой пункт — «не знаем» (правка
 * ревью 02.12.2026): он не засчитывается и не штрафует — ни в выполненных,
 * ни в применимых (только в числе спорных), условия пунктов и ограничители
 * на нём не срабатывают; одинаково у проверок и у ошибок.
 * Только типы и константы.
 */

/**
 * Почему вердикт спорный: quote_not_found — цитата пункта не нашлась в
 * расшифровке; wrong_speaker — цитату сказала не та сторона (нужны слова
 * менеджера, а это клиент, или наоборот); quote_not_proving — проверка
 * моделью: цитата сама по себе пункт не доказывает; facts_conflict
 * (07.12.2026) — вердикт модели спорит с фактами того же разбора (поле
 * `facts` пункта, methodology-facts.types). Порядок — порядок причин в
 * итоге пункта.
 */
export const CHECKPOINT_DISPUTE_REASONS = [
    'quote_not_found',
    'wrong_speaker',
    'quote_not_proving',
    'facts_conflict',
] as const;
export type CheckpointDisputeReason =
    (typeof CHECKPOINT_DISPUTE_REASONS)[number];
/** Причина «пункт спорит с фактами разбора» — единственное место кода. */
export const CHECKPOINT_DISPUTE_FACTS_CONFLICT =
    'facts_conflict' satisfies CheckpointDisputeReason;

/**
 * Проверка вердиктов в конфиге методики. Задан объект (хотя бы пустой) —
 * проверки кодом по расшифровке (цитата нашлась, слова той стороны);
 * `quotes: true` — вдобавок проверка цитат моделью (один короткий запрос
 * на разбор без расшифровки). Не задан — проверок нет.
 */
export interface MethodologyVerify {
    /** Спрашивать модель, доказывает ли цитата пункт; не задано — нет. */
    quotes?: boolean;
}

/** Спорные пункты разбора: код пункта → причины (порядок CHECKPOINT_DISPUTE_REASONS). */
export type CheckpointDisputes = Readonly<
    Record<string, readonly CheckpointDisputeReason[]>
>;

/** Итог проверки вердиктов, с которым считается методика. */
export interface MethodologyVerification {
    disputes: CheckpointDisputes;
    /**
     * Пункты, чью цитату проверить не удалось (короткая или неразличимая
     * без дословного вхождения, запрос проверки не удался, модель по пункту
     * не ответила): спорными они не помечены. Нет — всё проверено.
     */
    quotesUnchecked?: readonly string[];
}

/** Причины по порядку справочника, без повторов. */
export function orderedDisputeReasons(
    reasons: readonly CheckpointDisputeReason[],
): CheckpointDisputeReason[] {
    return CHECKPOINT_DISPUTE_REASONS.filter(reason =>
        reasons.includes(reason),
    );
}

/** Спорные пункты с ещё одной причиной у пункта `code` (исходные не меняются). */
export function withDisputeReason(
    disputes: CheckpointDisputes,
    code: string,
    reason: CheckpointDisputeReason,
): Record<string, CheckpointDisputeReason[]> {
    return {
        ...Object.fromEntries(
            Object.entries(disputes).map(([key, value]) => [key, [...value]]),
        ),
        [code]: orderedDisputeReasons([...(disputes[code] ?? []), reason]),
    };
}
