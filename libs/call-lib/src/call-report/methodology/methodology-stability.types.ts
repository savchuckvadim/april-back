import type { CheckpointStatus } from './methodology.types';

/**
 * Устойчивость выводов методики (04.12.2026). Замер на семи трудных
 * звонках: при повторном разборе того же разговора менялось 12–15 %
 * выводов по пунктам, модель ставила «сделано» двум взаимоисключающим
 * пунктам и устойчиво путала «не сделано» с «неприменимо». Отсюда:
 * взаимоисключение (`excludedBy`), применимость, которую решает код
 * (`applicable`), и голосование трёх попыток прохода (`passVotes`). Всё
 * включается только полями конфига: методика без них считается как
 * раньше. Только типы и константы — расчёт в methodology-exclusion и
 * methodology-applicability, проверка конфига в
 * methodology-stability.validator, голосование — в проходе event-sales.
 */

/**
 * Сколько раз задаётся каждый запрос прохода методики: 1 — один раз, как
 * раньше; 3 — трижды, вывод по пункту — большинством.
 */
export const METHODOLOGY_PASS_VOTES = [1, 3] as const;
export type MethodologyPassVotes = (typeof METHODOLOGY_PASS_VOTES)[number];
export const METHODOLOGY_PASS_VOTES_DEFAULT: MethodologyPassVotes = 1;

/** Новое поле верхнего уровня конфига: голосование прохода. */
export interface MethodologyStabilityFields {
    /** Попыток на каждый запрос прохода; нет — один (METHODOLOGY_PASS_VOTES). */
    passVotes?: MethodologyPassVotes;
}

/** Попыток на каждый запрос прохода с учётом умолчания. */
export const methodologyPassVotesOf = (
    methodology: MethodologyStabilityFields,
): MethodologyPassVotes =>
    methodology.passVotes ?? METHODOLOGY_PASS_VOTES_DEFAULT;

/** Кодов ошибок в `excludedBy` пункта — от 1 до 5. */
export const CHECKPOINT_EXCLUDED_BY_MAX = 5;
/** Кодов в каждом списке `applicable` пункта — от 1 до 5. */
export const CHECKPOINT_APPLICABILITY_MAX = 5;

/** Списки условий применимости пункта. */
export const METHODOLOGY_APPLICABILITY_LISTS = [
    'onlyWhenDone',
    'notWhenDone',
    'requiredWhenDone',
] as const;
export type MethodologyApplicabilityList =
    (typeof METHODOLOGY_APPLICABILITY_LISTS)[number];

/**
 * Применимость пункта по статусам других пунктов: три независимых списка,
 * каждый включает своё направление правки «не сделано ↔ неприменимо».
 */
export interface MethodologyApplicability {
    /** Пункт неприменим, пока «сделаны» не все перечисленные: «не сделано» → «неприменимо». */
    onlyWhenDone?: string[];
    /** Пункт неприменим, когда «сделан» хотя бы один из перечисленных: «не сделано» → «неприменимо». */
    notWhenDone?: string[];
    /** Пункт обязателен, когда «сделаны» все перечисленные: ответ модели «неприменимо» → «не сделано». */
    requiredWhenDone?: string[];
    /**
     * Строгие ворота (07.12.2026): вывод «неприменим» по onlyWhenDone или
     * notWhenDone ставится поверх любого ответа модели — и «сделан», и
     * спорного, и неустойчивого (кроме не проверенного из-за сбоя). Для
     * пунктов, которые по смыслу оцениваются только после ворот.
     */
    strict?: true;
    /**
     * Пункт-ворота: у него только «сделан» или «неприменимо» — ответ модели
     * «не сделано» становится «неприменимо» (07.12.2026: модель ставит
     * «пропущен», хотя подсказка это запрещает, и пункт становится главным
     * проколом).
     */
    neverMissed?: true;
}

/** Флаги условий применимости (не списки кодов). */
export const METHODOLOGY_APPLICABILITY_FLAGS = [
    'strict',
    'neverMissed',
] as const;

/** Новые поля пункта-проверки, которую оценивает модель. */
export interface MethodologyCheckpointStabilityFields {
    /**
     * Коды пунктов-ошибок, при которых этот пункт не может быть «сделан»:
     * найдена хотя бы одна из них — пункт «не сделано».
     */
    excludedBy?: string[];
    /** Применимость пункта по статусам других пунктов. */
    applicable?: MethodologyApplicability;
}

/** Число голосов попыток прохода по статусам пункта. */
export type CheckpointVotes = Partial<Record<CheckpointStatus, number>>;

/** Новые поля итога пункта; у прежних методик их нет. */
export interface CheckpointStabilityResultFields {
    /** Код ошибки, из-за которой пункт не засчитан (взаимоисключение). */
    excludedBy?: string;
    /** Статус «не сделано / неприменимо» поставлен условием применимости. */
    gated?: true;
    /**
     * Ответы модели по пункту разошлись — вердикта нет: пункт не
     * засчитывается и не штрафует, как спорный.
     */
    unstable?: true;
    /** Голоса по статусам; есть, только когда голосовавшие попытки разошлись. */
    votes?: CheckpointVotes;
}

/** Признаки сведённого ответа модели по пункту — хранятся вместе с ответом прохода. */
export type CheckpointVoteFields = Pick<
    CheckpointStabilityResultFields,
    'unstable' | 'votes'
>;

/** Подпись неустойчивого пункта для людей (лента сделки, проверка разбора). */
export const CHECKPOINT_UNSTABLE_TITLE = 'не определить: ответы разошлись';
