import {
    orderedDisputeReasons,
    type CheckpointDisputeReason,
} from './methodology-verify.types';

/**
 * Подписи проверки вердиктов для людей (каталог формы, лента сделки,
 * страница звонка, проверка разбора в админке): по-русски, без кодов.
 */

/** Статус спорного пункта словами. */
export const CHECKPOINT_DISPUTED_TITLE = 'спорно';

/** Причины «спорно» — коротко, со строчной (для строки «спорно: …»). */
export const CHECKPOINT_DISPUTE_REASON_TITLES: Readonly<
    Record<CheckpointDisputeReason, string>
> = {
    quote_not_found: 'цитата не найдена в разговоре',
    wrong_speaker: 'в цитате слова другой стороны',
    quote_not_proving: 'цитата не доказывает пункт',
    facts_conflict: 'в итогах разговора записано иначе',
};

/** Пояснения причин для формы методики. */
export const CHECKPOINT_DISPUTE_REASON_HINTS: Readonly<
    Record<CheckpointDisputeReason, string>
> = {
    quote_not_found:
        'Пункт требует дословной цитаты, а такой фразы в расшифровке нет: модель пересказала или придумала.',
    wrong_speaker:
        'Цитату сказала не та сторона: пункт о словах менеджера, а говорил клиент (или наоборот). Нужна разметка говорящих.',
    quote_not_proving:
        'Отдельная проверка моделью: цитата о другом, это только вопрос без нужного ответа или для пункта приходится додумывать.',
    facts_conflict:
        'Вердикт пункта спорит с итогами того же разбора (поле «facts» пункта): например, пункт «назначил показ» пропущен, а в следующем шаге записан показ со временем. Без модели, бесплатно; действует и при «выполнен», и при «пропущен». Условия confirm также снимают спор «цитата не доказывает пункт» у выполненного пункта.',
};

/** Поля проверки вердиктов в конфиге — для формы методики. */
export const METHODOLOGY_VERIFY_OPTIONS = ['verify', 'verify.quotes'] as const;
export type MethodologyVerifyOption =
    (typeof METHODOLOGY_VERIFY_OPTIONS)[number];

/** Подписи и пояснения полей проверки вердиктов. */
export const METHODOLOGY_VERIFY_OPTION_ENTRIES: Readonly<
    Record<MethodologyVerifyOption, { title: string; hint: string }>
> = {
    verify: {
        title: 'Проверять вердикты по расшифровке',
        hint: 'Пункт «выполнен» без надёжного доказательства показывается «спорно»: цитата не нашлась в расшифровке или её сказала не та сторона. Спорный пункт — «не знаем»: не засчитывается и не штрафует, ограничители по нему не срабатывают. Без модели, бесплатно.',
    },
    'verify.quotes': {
        title: 'Проверять цитаты моделью',
        hint: 'Вдобавок короткий запрос к модели на разбор (без расшифровки; при пропусках в ответе — ещё один повторный): доказывает ли цитата пункт сама по себе. Нет — пункт «спорно». Запрос не удался или модель по пункту не ответила — разбор не страдает, пункт не помечается и попадает в «не проверено».',
    },
};

/** «спорно: причина; причина» — строка пункта для людей. */
export function disputedTitleOf(
    reasons: readonly CheckpointDisputeReason[] | undefined,
): string {
    const titles = orderedDisputeReasons(reasons ?? []).map(
        reason => CHECKPOINT_DISPUTE_REASON_TITLES[reason],
    );
    return titles.length > 0
        ? `${CHECKPOINT_DISPUTED_TITLE}: ${titles.join('; ')}`
        : CHECKPOINT_DISPUTED_TITLE;
}
