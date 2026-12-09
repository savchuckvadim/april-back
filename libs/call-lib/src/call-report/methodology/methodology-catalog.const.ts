import {
    CALL_REPORT_CALL_TYPE_ITEMS,
    CALL_REPORT_SECTIONS,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { KNOWN_KNOWLEDGE_KINDS } from '@lib/ai-rag';
import {
    METHODOLOGY_KNOWLEDGE_KINDS,
    type MethodologyKnowledgeKind,
} from '../knowledge-budget/knowledge-budgets';
import { CORE_CAPS } from './core-caps.const';
import { POLYANSKY_METHODOLOGY } from './polyansky.methodology';
import {
    ANCHOR_BANDS,
    CHECKPOINT_EVIDENCE_KINDS,
    CHECKPOINT_KINDS,
    CHECKPOINT_STATUSES,
    CHECKPOINT_SUBJECTS,
    METHODOLOGY_CAP_TARGETS,
    METHODOLOGY_CONDITION_OPS,
    METHODOLOGY_FACT_FIELDS,
    METHODOLOGY_GROUPS_MAX,
    METHODOLOGY_PASS_MODES,
    type CheckpointKind,
    type CheckpointStatus,
    type CheckpointSubject,
    type MethodologyCap,
    type MethodologyCapTarget,
    type MethodologyCheckpoint,
    type MethodologyConditionOp,
    type MethodologyFactField,
    type MethodologyPassMode,
} from './methodology.types';
import {
    CHECKPOINT_DISPUTE_REASON_HINTS,
    CHECKPOINT_DISPUTE_REASON_TITLES,
    METHODOLOGY_VERIFY_OPTION_ENTRIES,
    METHODOLOGY_VERIFY_OPTIONS,
    type MethodologyVerifyOption,
} from './methodology-verify.const';
import {
    CHECKPOINT_DISPUTE_REASONS,
    type CheckpointDisputeReason,
} from './methodology-verify.types';

/**
 * Каталог для формы-брифа методики в админке: справочники с русскими
 * подписями (типы звонков, разделы, факты и операции условий, виды
 * подтверждения, цели ограничителей), пункты-кандидаты из встроенной
 * методики и ограничители ядра — чтобы свою методику портала собирать
 * галочками и выбором, а не вручную по кодам.
 */

export interface CatalogEntry<Code extends string = string> {
    code: Code;
    title: string;
    /** Пояснение для подсказки в форме. */
    hint?: string;
}

/** Факты разбора для условий — подписи для конструктора условий. */
export const METHODOLOGY_FACT_TITLES: Readonly<
    Record<MethodologyFactField, string>
> = {
    needsFound: 'Потребности выявлены (да/нет)',
    needsCount: 'Число выявленных потребностей',
    presentationDone: 'Презентация проведена (да/нет)',
    priceDiscussed: 'Цена обсуждалась (да/нет)',
    productive: 'Звонок результативный (да/нет)',
    nextStepSet: 'Следующий шаг назначен (да/нет)',
    nextStepDate: 'Дата следующего шага',
    nextStepTime: 'Время следующего шага',
    nextStepGoal: 'Цель следующего шага',
    nextStepClientAction: 'Действие клиента до следующего контакта',
    nextStepManagerAction: 'Действие менеджера до следующего контакта',
    nextStepComplete: 'Шаг полный: дата, время и цель (да/нет)',
    nextStepKind:
        'Вид следующего шага (показ, доступ, КП, счёт, созвон, другое)',
    nextStepHasWhen: 'У шага есть дата или время (да/нет)',
    talkRatioPct: 'Доля речи менеджера, %',
    questionsCount: 'Число вопросов менеджера',
    interlocutorRole: 'Роль собеседника (ЛПР, пользователь, секретарь)',
    specialist: 'Специальность собеседника',
    hvostDesire: 'Хвост: желание работать (да/нет)',
    hvostOffered: 'Хвост: что предложили (да/нет)',
    hvostPriceReaction: 'Хвост: реакция на цену (да/нет)',
    hvostDecisionProcess: 'Хвост: процесс принятия решения (да/нет)',
    hvostDecisionWay: 'Хвост: выход на решение (да/нет)',
    spiralsFull: 'Полных спиралей презентации',
    spiralsWithoutNeed: 'Витков без связи с потребностью',
    spiralsWithoutQuestion: 'Витков без вопроса клиенту',
    dealProgressScore: 'Продвижение сделки по звонку (1–5)',
    connectionLost:
        'Разговор прерван: связь прервалась или клиент закончил по своим обстоятельствам',
};

/** Операции условий — подписи. */
export const METHODOLOGY_OP_TITLES: Readonly<
    Record<MethodologyConditionOp, string>
> = {
    is: 'равно',
    not: 'не равно',
    empty: 'пусто',
    not_empty: 'не пусто',
    lt: 'меньше',
    lte: 'не больше',
    gt: 'больше',
    gte: 'не меньше',
    above_norm: 'выше нормы типа звонка',
    within_norm: 'в норме типа звонка',
    checkpoint_missed: 'пункт пропущен',
    checkpoint_done: 'пункт выполнен',
};

const EVIDENCE_TITLES = {
    quote: 'нужна дословная цитата',
    fact: 'факт разговора, цитата по возможности',
} as const;

/** Русские подписи статусов пункта методики в разборе. */
export const CHECKPOINT_STATUS_TITLES = {
    done: 'выполнен',
    missed: 'пропущен',
    not_applicable: 'не применимо',
} as const;

/** Подписи статусов пункта-ошибки: done — ошибка была, missed — не было. */
export const CHECKPOINT_ERROR_STATUS_TITLES: Readonly<
    Record<CheckpointStatus, string>
> = {
    done: 'ошибка допущена',
    missed: 'ошибки нет',
    not_applicable: 'не применимо',
};

/** Подпись пункта, не проверенного из-за сбоя запроса его группы. */
export const CHECKPOINT_UNCHECKED_TITLE = 'не проверено из-за сбоя';

/** Подпись пункта-правила, не оценённого из-за спорного пункта в его условии. */
export const CHECKPOINT_DISPUTED_DEPENDENCY_TITLE =
    'не оценено: зависит от спорного пункта';

/** Виды пункта — подписи и пояснения для формы. */
export const CHECKPOINT_KIND_ENTRIES: Readonly<
    Record<CheckpointKind, Omit<CatalogEntry, 'code'>>
> = {
    check: {
        title: 'Проверка: менеджер сделал',
        hint: 'Выполнен — менеджер сделал то, что в пункте. Входит в долю выполнения.',
    },
    error: {
        title: 'Ошибка: менеджер допустил',
        hint: 'Формулируйте саму ошибку («Подменил показ демо-доступом»), не запрет. «Выполнен» — ошибка была (с цитатой), «пропущен» — не было. В долю выполнения не входит: свои счётчики ошибок.',
    },
};

/** Чьи слова подтверждают пункт — подписи и пояснения. */
export const CHECKPOINT_SUBJECT_ENTRIES: Readonly<
    Record<CheckpointSubject, Omit<CatalogEntry, 'code'>>
> = {
    manager: {
        title: 'Слова менеджера',
        hint: 'Цитата — реплика менеджера (как раньше).',
    },
    client: {
        title: 'Слова клиента',
        hint: 'Пункт о том, что сказал клиент: цитата — реплика клиента, слова менеджера не считаются.',
    },
};

/** Режимы прохода методики — подписи и пояснения. */
export const METHODOLOGY_PASS_MODE_ENTRIES: Readonly<
    Record<MethodologyPassMode, Omit<CatalogEntry, 'code'>>
> = {
    single: {
        title: 'Одним запросом',
        hint: 'Все пункты типа звонка — один запрос к модели (как раньше).',
    },
    groups: {
        title: 'По группам пунктов',
        hint: `Каждая группа пунктов — отдельный запрос с той же расшифровкой, спирали — своим запросом. Точнее на длинных списках (разумно 6–10 пунктов в группе), не больше ${METHODOLOGY_GROUPS_MAX} групп на тип звонка; дороже по токенам.`,
    },
};

/** Пункт-кандидат каталога: пункт встроенной методики с пометкой «правило кода». */
export interface CatalogCheckpoint extends MethodologyCheckpoint {
    /** Считается кодом по фактам, у модели не спрашивается. */
    byRule: boolean;
    /** Откуда пункт: код встроенной методики. */
    source: string;
}

/** Вид базы знаний, который методика может объявить своим. */
export interface CatalogKnowledgeKind extends MethodologyKnowledgeKind {
    title: string;
}

export interface MethodologyCatalog {
    callTypes: CatalogEntry[];
    sections: CatalogEntry[];
    factFields: CatalogEntry<MethodologyFactField>[];
    conditionOps: CatalogEntry<MethodologyConditionOp>[];
    evidenceKinds: CatalogEntry[];
    /** Виды пункта: проверка или ошибка. */
    checkpointKinds: CatalogEntry<CheckpointKind>[];
    /** Чьи слова подтверждают пункт. */
    checkpointSubjects: CatalogEntry<CheckpointSubject>[];
    /** Режимы прохода методики. */
    passModes: CatalogEntry<MethodologyPassMode>[];
    /** Предел групп пунктов на тип звонка в режиме групп. */
    groupsMax: number;
    /** Поля проверки вердиктов (`verify`, `verify.quotes`). */
    verifyOptions: CatalogEntry<MethodologyVerifyOption>[];
    /** Причины «спорно» у пункта в разборе. */
    disputeReasons: CatalogEntry<CheckpointDisputeReason>[];
    statuses: CatalogEntry[];
    capTargets: CatalogEntry<MethodologyCapTarget>[];
    anchorBands: string[];
    /** Пункты-кандидаты встроенных методик — выбираются галочками. */
    checkpoints: CatalogCheckpoint[];
    /** Ограничители ядра — действуют всегда, в форме только для справки. */
    coreCaps: MethodologyCap[];
    /** Виды базы знаний для прохода методики, с бюджетом знаков. */
    knowledgeKinds: CatalogKnowledgeKind[];
}

const SECTION_TITLES = new Map<string, string>(
    CALL_REPORT_SECTIONS.map(section => [section.code, section.title]),
);

/** Каталог собирается из констант кода — всегда актуален. */
export function buildMethodologyCatalog(): MethodologyCatalog {
    return {
        callTypes: CALL_REPORT_CALL_TYPE_ITEMS.map(item => ({
            code: item.CODE,
            title: item.VALUE,
        })),
        sections: CALL_REPORT_SECTIONS.map(section => ({
            code: section.code,
            title: section.title,
        })),
        factFields: METHODOLOGY_FACT_FIELDS.map(code => ({
            code,
            title: METHODOLOGY_FACT_TITLES[code],
        })),
        conditionOps: METHODOLOGY_CONDITION_OPS.map(code => ({
            code,
            title: METHODOLOGY_OP_TITLES[code],
        })),
        evidenceKinds: CHECKPOINT_EVIDENCE_KINDS.map(code => ({
            code,
            title: EVIDENCE_TITLES[code],
        })),
        checkpointKinds: CHECKPOINT_KINDS.map(code => ({
            code,
            ...CHECKPOINT_KIND_ENTRIES[code],
        })),
        checkpointSubjects: CHECKPOINT_SUBJECTS.map(code => ({
            code,
            ...CHECKPOINT_SUBJECT_ENTRIES[code],
        })),
        passModes: METHODOLOGY_PASS_MODES.map(code => ({
            code,
            ...METHODOLOGY_PASS_MODE_ENTRIES[code],
        })),
        groupsMax: METHODOLOGY_GROUPS_MAX,
        verifyOptions: METHODOLOGY_VERIFY_OPTIONS.map(code => ({
            code,
            ...METHODOLOGY_VERIFY_OPTION_ENTRIES[code],
        })),
        disputeReasons: CHECKPOINT_DISPUTE_REASONS.map(code => ({
            code,
            title: CHECKPOINT_DISPUTE_REASON_TITLES[code],
            hint: CHECKPOINT_DISPUTE_REASON_HINTS[code],
        })),
        statuses: CHECKPOINT_STATUSES.map(code => ({
            code,
            title: CHECKPOINT_STATUS_TITLES[code],
        })),
        capTargets: METHODOLOGY_CAP_TARGETS.map(code => ({
            code,
            title:
                code === 'total'
                    ? 'Итоговая оценка'
                    : (SECTION_TITLES.get(code) ?? code),
        })),
        anchorBands: [...ANCHOR_BANDS],
        checkpoints: POLYANSKY_METHODOLOGY.checkpoints.map(checkpoint => ({
            ...checkpoint,
            byRule: checkpoint.rule !== undefined,
            source: POLYANSKY_METHODOLOGY.code,
        })),
        coreCaps: [...CORE_CAPS],
        knowledgeKinds: METHODOLOGY_KNOWLEDGE_KINDS.map(item => ({
            ...item,
            title:
                KNOWN_KNOWLEDGE_KINDS.find(info => info.kind === item.kind)
                    ?.title ?? item.kind,
        })),
    };
}
