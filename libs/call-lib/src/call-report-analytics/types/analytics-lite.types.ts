/**
 * Лёгкая строка звонка для AI-аналитики ОП (пульс, повестка РОПа, утренний
 * дайджест): транскрипция БЕЗ текста + только нужные поля user_result
 * глубокого разбора. Отсутствующие в разборе значения — null / [].
 *
 * Имена полей user_result — из AgentCallAnalysisDto (apps/event-sales,
 * agent-gate): sections[].asWas / alternatives, objections[].quote /
 * handled / outcome, nextStep {set, date}, riskFlags, coachingPriority,
 * weightedScore, versions.
 */
import type {
    CheckpointKind,
    CheckpointStatus,
} from '../../call-report/methodology/methodology.types';

/** Раздел разговора (GREETING, NEEDS, …) с фразой «как было» и вариантами. */
export interface AnalyticsLiteSection {
    section: string;
    /** Актуальность раздела для типа звонка (0 — раздел не применим). */
    relevance: number;
    score: number | null;
    /** Фраза менеджера как была (цитата для повестки/дайджеста). */
    asWas: string | null;
    /** Альтернативные формулировки от разбора. */
    alternatives: string[];
}

/** Возражение клиента: категория, цитата, отработано ли, исход. */
export interface AnalyticsLiteObjection {
    category: string | null;
    quote: string | null;
    handled: boolean | null;
    /** continued / converted / disengaged (строкой — справочник агента). */
    outcome: string | null;
    /** Секунда начала цитаты в записи (П6); null — таймкода нет. */
    at?: number | null;
    /** Первая реакция менеджера: answer / clarify / other (П8); null — нет. */
    reaction?: string | null;
    /** Тема возражения для отчётов (focus-v3.1); null — старый разбор. */
    topic?: string | null;
}

/** Следующий шаг: назначен ли и на какую дату (YYYY-MM-DD). */
export interface AnalyticsLiteNextStep {
    set: boolean;
    date: string | null;
    /** Вид шага: presentation / demo_access / offer / invoice / callback / other; null — нет. */
    kind?: string | null;
}

/**
 * Доказательство риск-флага (разбор focus-v2.4, 20.10.2026): код флага,
 * дословная цитата, чья реплика и секунда начала в записи. Текста
 * транскрипта в проекции нет — только цитата, которую покажет витрина.
 */
export interface AnalyticsLiteRiskEvidence {
    flag: string;
    quote: string;
    /** manager / client (строкой — справочник агента); null — нет. */
    speaker: string | null;
    /** Секунда начала цитаты в записи; null — таймкода нет. */
    at: number | null;
}

export interface AnalyticsCallLiteRow {
    transcriptionId: string;
    /** Bitrix-id менеджера (null — звонок обработан до сохранения менеджера). */
    managerId: string | null;
    callStartedAt: Date | null;
    durationSec: number | null;
    /** Тип звонка: разбор агента → классификатор; null — не определён. */
    callType: string | null;
    /** Есть ли глубокий разбор (agent-analysis) — по нему считаются метрики. */
    analysisPresent: boolean;
    /**
     * Оценка звонка в единой шкале 0–100: weightedScore разбора
     * (Σ score×relevance / Σ relevance × 10 — метрика трендов,
     * S = mean(weightedScore/10)); у старых разборов без weightedScore —
     * итоговая score 1–10, приведённая к 0–100. null — разбора нет.
     */
    score: number | null;
    nextStep: AnalyticsLiteNextStep | null;
    riskFlags: string[];
    /**
     * Доказательства риск-флагов (цитаты). Поле необязательное: выборка
     * `loadLite` заполняет его всегда, старые сериализованные строки
     * (кэш, фикстуры) его не несут — читатель готов к `undefined`.
     */
    riskEvidence?: AnalyticsLiteRiskEvidence[];
    coachingPriority: string | null;
    sections: AnalyticsLiteSection[];
    objections: AnalyticsLiteObjection[];
    /** Версии разбора (prompt/rubric/registry/attribution/classifier). */
    versions: Record<string, string> | null;
    /**
     * Маркеры стиля менеджера (поток S3) — см. AnalyticsLiteStyle.
     * Поле необязательное: выборка `loadLite` заполняет его всегда, а
     * старые сериализованные строки (кэш, фикстуры) его не несут —
     * читатель обязан быть готов к `undefined`.
     */
    style?: AnalyticsLiteStyle;
    /**
     * Методика и продвижение сделки (разбор focus-v3.0, 01.11.2026) — см.
     * AnalyticsLiteMethodology. Поле необязательное по той же причине, что
     * и style: старые сериализованные строки его не несут.
     */
    methodology?: AnalyticsLiteMethodology;
    /**
     * Факты для отчётов руководителю (focus-v3.1, 06.11.2026) — см.
     * AnalyticsLiteReportFacts. Необязательное по той же причине: старые
     * сериализованные строки его не несут.
     */
    report?: AnalyticsLiteReportFacts;
    /**
     * Разговор из нескольких записей: у ГЛАВНОЙ (последней) записи
     * `durationSec` — длительность ВСЕГО разговора, а это поле хранит число
     * записей и длительность самой главной. У обычного звонка поля нет.
     * Необязательное: старые сериализованные строки (кэш, фикстуры) его не
     * несут — читатель готов к `undefined`.
     */
    conversation?: AnalyticsLiteConversation;
}

/** Состав разговора из нескольких записей — у главной записи. */
export interface AnalyticsLiteConversation {
    /** Сколько записей в разговоре (от 2). */
    records: number;
    /** Длительность самой главной записи, секунд; null — неизвестна. */
    ownDurationSec: number | null;
}

/**
 * Ранняя запись разговора из нескольких записей: связь оборвалась, менеджер
 * перезвонил, разбор всего разговора лежит у главной (последней) записи.
 * Звонком не считается и в `rows` не попадает; читателям нужна, чтобы
 * показать запись в списке разборов и вести на страницу главной записи.
 */
export interface AnalyticsEarlyRecord {
    transcriptionId: string;
    /** Bitrix-id менеджера (null — не сохранён). */
    managerId: string | null;
    callStartedAt: Date | null;
    /** Длительность ЭТОЙ записи, секунд. */
    durationSec: number | null;
    /** Тип звонка из классификатора; null — не определён. */
    callType: string | null;
    /** Номер расшифровки главной записи, у которой разбор всего разговора. */
    mainTranscriptionId: string;
    /** Порядковый номер записи в разговоре, с 1. */
    order: number;
}

/** Сбой не по вине разговора: код справочника и цитата. */
export interface AnalyticsLiteIssue {
    code: string;
    quote: string | null;
}

/** Цена, прозвучавшая в разговоре. */
export interface AnalyticsLitePrice {
    amount: number;
    /** За сколько месяцев названа; null — срок не прозвучал. */
    periodMonths: number | null;
    product: string | null;
    /** list / promo (строкой — справочник отчёта); null — нет. */
    kind: string | null;
}

/** Самопредставление менеджера. */
export interface AnalyticsLiteSelfIntro {
    introduced: boolean | null;
    companyNamed: boolean | null;
    /** none / honest / evasive; null — нет. */
    offerQuestion: string | null;
}

/**
 * Факты для отчётов руководителю и собственнику (постановка
 * ai/tasks/2026-11-06-owner-period-report.md, §3). Старый разбор без этих
 * полей — null и пустые списки; отчёт показывает «признак считается с даты X».
 */
export interface AnalyticsLiteReportFacts {
    /** advanced / callback_dated / postponed / refused / no_contact / connection_lost; null — нет. */
    outcome: string | null;
    issues: AnalyticsLiteIssue[];
    prices: AnalyticsLitePrice[];
    upsellAttempted: boolean | null;
    upsellKind: string | null;
    selfIntro: AnalyticsLiteSelfIntro | null;
    /**
     * Кто закончил разговор раньше его конца (focus-v3.9, 09.12.2026):
     * `client` — клиент по своим обстоятельствам; null — обычное
     * завершение или разбор без признака. Поле необязательное: выборка
     * `loadLite` заполняет его всегда, старые сериализованные строки (кэш,
     * фикстуры) его не несут — читатель готов к `undefined`.
     */
    endedBy?: string | null;
}

/** Статус одного пункта методики в разборе звонка. */
export interface AnalyticsLitePoint {
    /** Код пункта методики (`pres.spirals_min`). */
    code: string;
    status: CheckpointStatus;
    /**
     * Вид пункта в разборе; есть только у ошибки (error). Список разборов
     * сверяет его с видом пункта в текущей методике: не совпал — пункт
     * читается как «не проверялся» (статус хранится по коду).
     */
    kind?: CheckpointKind;
    /**
     * Вердикт «выполнен» оспорен проверкой методики (`verify`): в фильтрах
     * списка пункт — «не проверялся». Нет — не оспорен.
     */
    disputed?: true;
}

/**
 * Факты методики и продвижения из разбора (dto.methodology, dto.dealProgress,
 * dto.capsTriggered): без методики на портале code и счётчики пунктов —
 * null, продвижение и ограничители ядра считаются всегда.
 */
export interface AnalyticsLiteMethodology {
    /** Код методики разбора; null — разбор одним ядром. */
    code: string | null;
    /** Обязательных пунктов выполнено / применимо; null — без методики. */
    checkpointsDone: number | null;
    checkpointsTotal: number | null;
    /** Полных спиралей презентации; null — не считались. */
    spiralsFull: number | null;
    /** Минимум полных витков по методике разбора; null — не считались. */
    spiralsMinFull: number | null;
    /** Продвижение сделки по звонку 1–5; null — тип без продвижения. */
    dealProgress: number | null;
    /** Сколько ограничителей срезали оценку (ядро + методика). */
    capsApplied: number;
    /**
     * Статусы пунктов методики по звонку — для фильтров списка разборов.
     * У звонка с разбором выборка `loadLite` заполняет всегда (без
     * методики — пусто); старые сериализованные строки поля не несут —
     * читатель готов к `undefined`.
     */
    points?: AnalyticsLitePoint[];
}

/**
 * Маркеры стиля из глубокого разбора (документ
 * `ai/tasks/ai-analytics-manager-style.md`, §7.1, доработка §7.2 п. 2):
 * поля, которые в разборе УЖЕ есть, но в лёгкую проекцию не попадали.
 *
 * Все значения — как их отдал разбор; чего нет или что не того типа →
 * null. Числа `talkRatioPct` и `questionsCount` во внутреннем конвейере —
 * ОЦЕНКА LLM по транскрипту без разметки ролей (кодом они считаются
 * только при размеченном `dialog[]` внешнего агент-контура), поэтому ось
 * «инициатива» на них идёт с пониженным доверием.
 */
export interface AnalyticsLiteStyle {
    /** Доля речи менеджера, % 0–100 (оценка LLM). */
    talkRatioPct: number | null;
    /** Вопросов менеджера за разговор (оценка LLM). */
    questionsCount: number | null;
    /** Выявлены ли потребности (0/1-маркер оси «вопросы против презентации»). */
    needsFound: boolean | null;
    /**
     * Потребности по правилу портала не оценивались (страховка «холодного
     * звонка» сработала) — только true. Нет поля — обычный разбор: читатели
     * понимают `needsFound` как раньше.
     */
    needsNotAssessed?: true;
    /** Сколько потребностей названо в разборе. */
    needsCount: number | null;
    /** Была ли презентация (зависит от presentationStrictness портала). */
    presentationDone: boolean | null;
    /** Сколько продуктов предложено. */
    productsOfferedCount: number | null;
    /** Обсуждалась ли цена (маркер оси «момент разговора о цене»). */
    priceDiscussed: boolean | null;
    /** Конкурентов упомянуто клиентом. */
    competitorsCount: number | null;
    /** Категория отказа (рыночная/исполнительская); null — отказа нет. */
    refusalCategory: string | null;
    /** С кем говорили: ЛПР, пользователь, секретарь (оффсет роли). */
    interlocutorRole: string | null;
    /** Состоялся ли контакт и есть ли продвижение по сделке. */
    productive: boolean | null;
    /**
     * Следование скрипту, % 0–100; null — скрипта разговора в разборе не
     * было (признак scriptIncluded), процент не учитывается.
     */
    scriptCompliance: number | null;
    /**
     * Направление звонка (страта оси «повторные касания»). Во внутреннем
     * конвейере поля пока НЕТ (паспорт звонка живёт в Redis) — заполнится
     * после доработки §7.2 п. 4, до неё всегда null.
     */
    callDirection: string | null;
}

/** Результат лёгкой выборки: строки после фильтров + статистика для meta. */
export interface AnalyticsLiteDataset {
    rows: AnalyticsCallLiteRow[];
    /** Звонков в периоде до фильтров; ранние записи разговоров не считаются. */
    totalCalls: number;
    skippedNoManager: number;
    /**
     * Ранние записи разговоров периода (только фильтр по менеджерам запроса).
     * Необязательное: старые сериализованные наборы его не несут.
     */
    earlyRecords?: AnalyticsEarlyRecord[];
}
