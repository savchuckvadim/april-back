import {
    CALL_REPORT_SECTION_CODES,
    type CallReportCallTypeCode,
    type CallReportSectionCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { AI_METHODOLOGY_CODE_PATTERN } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.types';
import type { MethodologyVerify } from './methodology-verify.types';
import {
    METHODOLOGY_NEXT_STEP_EXTRA_FACT_FIELDS,
    type MethodologyCheckpointFactsField,
} from './methodology-facts.types';
import type {
    MethodologyCheckpointFailField,
    MethodologyGoalFields,
} from './methodology-goal.types';
import type {
    MethodologyCheckpointStabilityFields,
    MethodologyStabilityFields,
} from './methodology-stability.types';

/**
 * Методика продаж как КОНФИГ (решения владельца 27.10 и 01.11.2026): набор
 * чек-пунктов, ограничителей оценки, якорей шкалы и справочников поверх
 * общего ядра разбора (7 разделов, факты, хвост/5К, продвижение сделки,
 * расширенный шаг). На портале выбирается одна методика или ни одной.
 * Только типы и константы — без DI и без обращений к модели.
 */

/** Слои хранения: общий слой April или своя методика портала. */
export const METHODOLOGY_SCOPES = ['common', 'portal'] as const;
export type MethodologyScope = (typeof METHODOLOGY_SCOPES)[number];

/** Откуда взята методика: встроенный конфиг кода или строка таблицы. */
export const METHODOLOGY_SOURCES = ['builtin', 'table'] as const;
export type MethodologySource = (typeof METHODOLOGY_SOURCES)[number];

/** Код методики: латиница, цифры, дефис; 2–64 знака — тот же шаблон, что у настройки портала. */
export const METHODOLOGY_CODE_PATTERN = AI_METHODOLOGY_CODE_PATTERN;
/** Код пункта или ограничителя: `pres.needs_confirmed`, `cold-no-price`. */
export const CHECKPOINT_CODE_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
/** Версия конфига `major.minor.patch`; меняется при правке пунктов. */
export const METHODOLOGY_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

/**
 * Чем подтверждается пункт у модели: quote — дословная цитата из разговора
 * с таймкодом; fact — факт разговора без цитаты (например, «не обсуждал
 * цену»). Пункт с `rule` у модели не спрашивается — считается кодом.
 */
export const CHECKPOINT_EVIDENCE_KINDS = ['quote', 'fact'] as const;
export type CheckpointEvidenceKind = (typeof CHECKPOINT_EVIDENCE_KINDS)[number];

/** Статус пункта в разборе. */
export const CHECKPOINT_STATUSES = [
    'done',
    'missed',
    'not_applicable',
] as const;
export type CheckpointStatus = (typeof CHECKPOINT_STATUSES)[number];

/**
 * Вид пункта (01.12.2026): check — проверка «менеджер сделал» (done —
 * сделал); error — ошибка «менеджер допустил» (done — ошибка БЫЛА, с
 * цитатой; missed — ошибки не было; not_applicable — ситуация не
 * возникла). Запрет «Не подменил демо…» модель судила наоборот —
 * формулировка ошибкой («Подменил демо…») судится верно. Ошибки не входят
 * в долю выполнения: у них свои счётчики. Не задан — check.
 */
export const CHECKPOINT_KINDS = ['check', 'error'] as const;
export type CheckpointKind = (typeof CHECKPOINT_KINDS)[number];
export const CHECKPOINT_KIND_DEFAULT: CheckpointKind = 'check';

/**
 * Чьи слова подтверждают пункт: manager — реплика менеджера (как было);
 * client — реплика КЛИЕНТА («Клиент сказал, что хочет работать с …»),
 * слова менеджера цитатой не считаются. Не задан — manager.
 */
export const CHECKPOINT_SUBJECTS = ['manager', 'client'] as const;
export type CheckpointSubject = (typeof CHECKPOINT_SUBJECTS)[number];
export const CHECKPOINT_SUBJECT_DEFAULT: CheckpointSubject = 'manager';

/**
 * Как спрашивать модель (01.12.2026): single — все пункты типа одним
 * запросом (как было); groups — каждая группа пунктов отдельным запросом
 * с той же расшифровкой и теми же общими правилами, спирали — своим
 * запросом. 21 пункт одним запросом судились заметно хуже, чем те же
 * пункты тремя запросами по 6–10. Не задан — single.
 */
export const METHODOLOGY_PASS_MODES = ['single', 'groups'] as const;
export type MethodologyPassMode = (typeof METHODOLOGY_PASS_MODES)[number];
export const METHODOLOGY_PASS_MODE_DEFAULT: MethodologyPassMode = 'single';

/**
 * Группа пунктов без `group` в режиме групп; явная группа `default` — та же
 * группа. Число пунктов в группе не ограничено — разумно 6–10.
 */
export const CHECKPOINT_GROUP_DEFAULT = 'default';
/** Код запроса спиралей в режиме групп — занят, группой пунктов быть не может. */
export const CHECKPOINT_GROUP_SPIRALS = 'spirals';
/** Предел групп пунктов на тип звонка в режиме групп (запросов к модели на звонок). */
export const METHODOLOGY_GROUPS_MAX = 12;

/**
 * Факты разбора, по которым код считает условия ограничителей и пунктов
 * с правилом. Значения собирает ядро из разбора (`MethodologyFacts`);
 * отсутствующий факт — «неизвестно», условие на нём не срабатывает
 * (кроме `empty`).
 */
export const METHODOLOGY_FACT_FIELDS = [
    'needsFound',
    'needsCount',
    'presentationDone',
    'priceDiscussed',
    'productive',
    'nextStepSet',
    'nextStepDate',
    'nextStepTime',
    'nextStepGoal',
    'nextStepClientAction',
    'nextStepManagerAction',
    /** Дата, время и цель следующего шага заполнены все три. */
    'nextStepComplete',
    ...METHODOLOGY_NEXT_STEP_EXTRA_FACT_FIELDS,
    'talkRatioPct',
    'questionsCount',
    'interlocutorRole',
    'specialist',
    'hvostDesire',
    'hvostOffered',
    'hvostPriceReaction',
    'hvostDecisionProcess',
    'hvostDecisionWay',
    'spiralsFull',
    'spiralsWithoutNeed',
    'spiralsWithoutQuestion',
    'dealProgressScore',
    /**
     * Разговор прерван (isCallCutShort): обрыв связи — исход или сбой
     * «связь прервалась» — либо клиент закончил разговор по своим
     * обстоятельствам (focus-v3.9, 09.12.2026). Имя поля прежнее: на него
     * ссылаются условия методик порталов.
     */
    'connectionLost',
] as const;
export type MethodologyFactField = (typeof METHODOLOGY_FACT_FIELDS)[number];

/**
 * Операции условий: is / not — равенство значению; empty / not_empty —
 * null, пустая строка или 0; lt / lte / gt / gte — числовое сравнение;
 * above_norm / within_norm — факт против нормы типа звонка (доля речи);
 * checkpoint_missed / checkpoint_done — статус другого пункта.
 */
export const METHODOLOGY_CONDITION_OPS = [
    'is',
    'not',
    'empty',
    'not_empty',
    'lt',
    'lte',
    'gt',
    'gte',
    'above_norm',
    'within_norm',
    'checkpoint_missed',
    'checkpoint_done',
] as const;
export type MethodologyConditionOp = (typeof METHODOLOGY_CONDITION_OPS)[number];

export type MethodologyFactValue = boolean | number | string | null;

export interface MethodologyCondition {
    op: MethodologyConditionOp;
    /** Поле факта — для всех операций, кроме checkpoint_*. */
    field?: MethodologyFactField;
    /** Значение сравнения для is / not / lt / lte / gt / gte. */
    value?: MethodologyFactValue;
    /** Код пункта — для checkpoint_missed / checkpoint_done. */
    checkpoint?: string;
}

/** Предел длины названия бейджа-фильтра пункта, в знаках. */
export const CHECKPOINT_BADGE_MAX_LENGTH = 28;

/** Пункт методики; `fail` — methodology-goal.types, `excludedBy` и `applicable` — methodology-stability.types, `facts` — methodology-facts.types. */
export interface MethodologyCheckpoint
    extends MethodologyCheckpointFailField,
        MethodologyCheckpointStabilityFields,
        MethodologyCheckpointFactsField {
    code: string;
    /** Формулировка, которую менеджер увидит в разборе дословно. */
    title: string;
    types: CallReportCallTypeCode[];
    evidence: CheckpointEvidenceKind;
    /** Обязательный пункт считается в долю выполнения; необязательный — только показывается. */
    mandatory: boolean;
    /** Подсказка модели, что именно искать (менеджеру не показывается). */
    hint?: string;
    /** Продукт, к которому привязан пункт (например, garant). */
    product?: string;
    /**
     * Короткое название бейджа-фильтра в списке разборов (до
     * CHECKPOINT_BADGE_MAX_LENGTH знаков); не задано — в фильтре
     * показывается формулировка пункта.
     */
    badge?: string;
    /**
     * Бейдж показывается в строке фильтров сразу; остальные пункты
     * добавляются выбором из списка. На разбор звонка не влияет.
     */
    badgeMain?: boolean;
    /** Правило кода (все условия — И): пункт считается по фактам, у модели не спрашивается. */
    rule?: MethodologyCondition[];
    /**
     * Пункт о завершении разговора (резюме договорённостей, следующий шаг,
     * прощание): при обрыве связи пропуск не засчитывается — статус
     * «пропущен» становится «не применимо».
     */
    ending?: boolean;
    /** Вид пункта: проверка или ошибка; не задан — проверка (CHECKPOINT_KINDS). */
    kind?: CheckpointKind;
    /** Чьи слова подтверждают пункт; не задан — менеджера (CHECKPOINT_SUBJECTS). */
    subject?: CheckpointSubject;
    /**
     * Группа пунктов для режима `passMode: 'groups'` (код вида
     * CHECKPOINT_CODE_PATTERN); не задана — группа CHECKPOINT_GROUP_DEFAULT.
     * В режиме single не действует.
     */
    group?: string;
}

/** Цель ограничителя: раздел или итоговая оценка. */
export const CAP_TARGET_TOTAL = 'total' as const;
export const METHODOLOGY_CAP_TARGETS = [
    ...CALL_REPORT_SECTION_CODES,
    CAP_TARGET_TOTAL,
] as const;
export type MethodologyCapTarget = (typeof METHODOLOGY_CAP_TARGETS)[number];

/** Потолок оценки — по шкале разделов 1–10 (для итога тоже 1–10). */
export const CAP_MAX_MIN = 1;
export const CAP_MAX_MAX = 10;

export interface MethodologyCap {
    code: string;
    /** Формулировка для карточки: «оценка ограничена: …». */
    title: string;
    /** Типы звонков, где действует; нет — все типы методики. */
    types?: CallReportCallTypeCode[];
    /** Условия срабатывания (все — И). */
    when: MethodologyCondition[];
    target: MethodologyCapTarget;
    max: number;
}

/** Полосы шкалы для якорей раздела. */
export const ANCHOR_BANDS = ['1-2', '3-4', '5-6', '7-8', '9-10'] as const;
export type AnchorBand = (typeof ANCHOR_BANDS)[number];
export type MethodologyAnchors = Partial<
    Record<CallReportSectionCode, Partial<Record<AnchorBand, string>>>
>;

/** Приоры актуальности разделов по типам звонков, 0–100. */
export type MethodologyRelevance = Partial<
    Record<
        CallReportCallTypeCode,
        Partial<Record<CallReportSectionCode, number>>
    >
>;

export interface MethodologySpirals {
    enabled: boolean;
    /** Минимум полных витков «потребность → свойство → связка → выгода → вопрос». */
    minFull: number;
    types: CallReportCallTypeCode[];
}

/** Слой справочника базы знаний: общий документ или документы методики. */
export const KNOWLEDGE_LAYER_SHARED = 'shared' as const;

/** Конфиг методики; названия групп и цели — methodology-goal.types, голосование — methodology-stability.types. */
export interface Methodology
    extends MethodologyGoalFields,
        MethodologyStabilityFields {
    code: string;
    title: string;
    version: string;
    /** Типы звонков, к которым методика применяется. */
    types: CallReportCallTypeCode[];
    /** Короткие правила методики для промпта («цену в холодном не обсуждаем»). */
    principles: string[];
    checkpoints: MethodologyCheckpoint[];
    caps: MethodologyCap[];
    spirals: MethodologySpirals;
    sectionAnchors?: MethodologyAnchors;
    relevance?: MethodologyRelevance;
    /** kind базы знаний → слой: `shared` или код методики. */
    knowledge?: Record<string, string>;
    /** Как спрашивать модель; не задан — single (METHODOLOGY_PASS_MODES). */
    passMode?: MethodologyPassMode;
    /**
     * Проверка вердиктов: пункт с ненадёжным «выполнен» — «спорно»
     * (methodology-verify.types); не задана — проверок нет.
     */
    verify?: MethodologyVerify;
}

/** Методика, выбранная для портала, с происхождением. */
export interface ResolvedMethodology {
    methodology: Methodology;
    scope: MethodologyScope;
    source: MethodologySource;
    /** `code@version` — метка в версиях разбора. */
    versionTag: string;
}

/** Метка методики в версиях разбора. */
export const methodologyVersionTag = (
    methodology: Pick<Methodology, 'code' | 'version'>,
): string => `${methodology.code}@${methodology.version}`;

/** Пункты методики, применимые к типу звонка. */
export const checkpointsForType = (
    methodology: Methodology,
    callType: string | null,
): MethodologyCheckpoint[] =>
    callType === null
        ? []
        : methodology.checkpoints.filter(checkpoint =>
              (checkpoint.types as readonly string[]).includes(callType),
          );

/** Вид пункта с учётом умолчания. */
export const checkpointKindOf = (
    checkpoint: Pick<MethodologyCheckpoint, 'kind'>,
): CheckpointKind => checkpoint.kind ?? CHECKPOINT_KIND_DEFAULT;

/** Чьи слова подтверждают пункт, с учётом умолчания. */
export const checkpointSubjectOf = (
    checkpoint: Pick<MethodologyCheckpoint, 'subject'>,
): CheckpointSubject => checkpoint.subject ?? CHECKPOINT_SUBJECT_DEFAULT;

/** Группа пункта с учётом умолчания. */
export const checkpointGroupOf = (
    checkpoint: Pick<MethodologyCheckpoint, 'group'>,
): string => checkpoint.group ?? CHECKPOINT_GROUP_DEFAULT;

/** Режим прохода методики с учётом умолчания. */
export const methodologyPassModeOf = (
    methodology: Pick<Methodology, 'passMode'>,
): MethodologyPassMode => methodology.passMode ?? METHODOLOGY_PASS_MODE_DEFAULT;

/** Ограничители, применимые к типу звонка (без `types` — все типы). */
export const capsForType = (
    caps: readonly MethodologyCap[],
    callType: string | null,
): MethodologyCap[] =>
    caps.filter(
        cap =>
            cap.types === undefined ||
            (callType !== null &&
                (cap.types as readonly string[]).includes(callType)),
    );
