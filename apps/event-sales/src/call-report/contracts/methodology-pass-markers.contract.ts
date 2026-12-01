import {
    checkpointKindOf,
    checkpointSubjectOf,
    type MethodologyCheckpoint,
} from '@lib/call-lib';

/**
 * Пометки пунктов прохода «методика» по виду и чьим словам (01.12.2026) и
 * строки запросов режима групп. Всё добавляется ТОЛЬКО к пунктам и
 * конфигам, где новое поле задано: задание прежних методик не меняется ни
 * на байт (methodology-pass.default-prompt.spec.ts).
 *
 * Зачем: запрет «Не подменил совместный просмотр демо-доступом» модель
 * судила наоборот — ставила done, цитируя само нарушение; формулировка
 * ошибкой («Подменил…», done — ошибка была) судится верно. Пункты о
 * клиенте («Клиент сказал, что хочет работать с …») требуют слов клиента,
 * а общее правило — цитату менеджера.
 */

/** Пометка пункта-ошибки в списке пунктов. */
export const ERROR_CHECKPOINT_MARKER =
    '[ОШИБКА: done — менеджер её допустил, missed — не допустил]';

/** Пометка пункта о словах клиента. */
export const CLIENT_CHECKPOINT_MARKER =
    '[СЛОВА КЛИЕНТА: цитата — реплика клиента, слова менеджера не считаются]';

/** Пояснение статусов пунктов-ошибок — только когда такие пункты есть в запросе. */
export const ERROR_CHECKPOINTS_RULES = `

ПУНКТЫ С ПОМЕТКОЙ «ОШИБКА» называют ошибку менеджера, а не шаг, который надо
сделать. Статус отвечает на вопрос «была ли эта ошибка в разговоре»:
- done — ошибка БЫЛА; обязательна цитата, где она прозвучала;
- missed — ошибки не было;
- not_applicable — ситуация, где её можно допустить, не возникла.
Не переворачивай статус: нашёл цитату с этой ошибкой — это done, не missed.`;

/** Пояснение цитаты пунктов о клиенте — только когда такие пункты есть в запросе. */
export const CLIENT_CHECKPOINTS_RULES = `

ПУНКТЫ С ПОМЕТКОЙ «СЛОВА КЛИЕНТА» — о том, что сказал клиент. Цитата для них —
дословная реплика КЛИЕНТА из расшифровки; слова менеджера (вопрос, пересказ,
подсказка) доказательством не считаются: клиент этого сам не сказал — done
не ставь.`;

/** Режим групп: запрос одних спиралей — пунктов в нём нет. */
export const GROUP_NO_CHECKPOINTS_LINE =
    '\n\nПункты методики в этом запросе не проверяются — их проверяют отдельные запросы. Верни checkpoints: [].';

/** Режим групп: запрос группы пунктов — спирали проверяет отдельный запрос. */
export const GROUP_SPIRALS_ELSEWHERE_LINE =
    '\n\nspirals — верни null: спирали проверяет отдельный запрос.';

/** Пометки пункта после пометки о цитате; у пункта по умолчанию — пусто. */
export function checkpointMarkers(checkpoint: MethodologyCheckpoint): string {
    return (
        (checkpointKindOf(checkpoint) === 'error'
            ? ` ${ERROR_CHECKPOINT_MARKER}`
            : '') +
        (checkpointSubjectOf(checkpoint) === 'client'
            ? ` ${CLIENT_CHECKPOINT_MARKER}`
            : '')
    );
}

/** Пояснения после статусов: по одному на вид пометок, что есть в запросе. */
export function checkpointRulesNotes(
    checkpoints: readonly MethodologyCheckpoint[],
): string {
    return (
        (checkpoints.some(item => checkpointKindOf(item) === 'error')
            ? ERROR_CHECKPOINTS_RULES
            : '') +
        (checkpoints.some(item => checkpointSubjectOf(item) === 'client')
            ? CLIENT_CHECKPOINTS_RULES
            : '')
    );
}
