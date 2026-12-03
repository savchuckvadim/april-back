import {
    CallReportLinkStatusCode,
    CallReportSectionCode,
} from '../config/call-report-smart.config';

/**
 * Контракт входа писателя смарта «AI-анализ звонков» — вынесен из writer'а
 * по лимиту файла; имена прежние, реэкспорт из writer'а и барели call-lib.
 */

/**
 * Режим записи карточки: создание новой или обновление существующей.
 * Передаётся в сборку полей явно — от него зависит, снимаются ли поля.
 */
export type CallReportSmartWriteMode = 'create' | 'update';

/**
 * Разбор одного раздела разговора для записи в смарт. Оценка и тексты —
 * поля с тремя состояниями (см. CallReportSmartItemInput): null — у
 * раздела их нет (неактуальный раздел: правило разбора портала или модель
 * сочли, что разговор до него не дошёл), при обновлении карточки снимаются.
 */
export interface CallReportSectionInput {
    section: CallReportSectionCode;
    relevance: number;
    score?: number | null;
    analysis?: string | null;
    advice?: string | null;
}

/**
 * Гранулярный «Хвост» — зеркало анкеты менеджера (op_xvost_*): пять
 * блоков по теме. Состав переписан 01.09.2026: было три галочки и две
 * даты, стало пять смысловых блоков, и пункты обязаны совпадать с
 * анкетой — иначе сверка «менеджер против AI» идёт по разным шкалам.
 * Пункт null — «не оценивался», при обновлении карточки поле снимается.
 */
export interface CallReportSmartHvostSteps {
    desire?: boolean | null;
    offered?: boolean | null;
    priceReaction?: boolean | null;
    decisionProcess?: boolean | null;
    decisionWay?: boolean | null;
}

/**
 * Гранулярные «5К» — зеркало анкеты менеджера (op_5k_*): пять блоков по
 * теме вместо прежних девяти вопросов. Пункт null — как у «Хвоста».
 */
export interface CallReportSmartFiveKItems {
    client?: boolean | null;
    company?: boolean | null;
    colleagues?: boolean | null;
    competitor?: boolean | null;
    criteria?: boolean | null;
}

/** Привязка к элементу списка отчётности. */
export interface CallReportListItemLink {
    itemId: string;
    status: CallReportLinkStatusCode;
}

/** Поле, не поместившееся в строку элемента (уходит в таймлайн). */
export interface CallReportSmartDroppedField {
    /** UF-ключ поля (camelCase). */
    key: string;
    /** Полное значение. */
    value: string;
}

/**
 * Данные для записи элемента смарта «AI-анализ звонков».
 *
 * ПУСТЫЕ ЗНАЧЕНИЯ. У большинства полей «нет значения» — undefined: поле в
 * запрос не попадает, карточка его не меняет. У полей разбора, которые
 * правила делают «не оценено» (пометка «null — снять» у поля), три
 * состояния:
 * - undefined — поля во входе нет: карточка не меняется. Так пишут все
 *   дописывающие проходы с неполным входом (ночной ревизор, сверки,
 *   базовый элемент) — им чужие поля трогать нельзя;
 * - null — разбор был, показателя нет (снят правилом показа или правилом
 *   разбора портала, модель ответила «не оценён»): при ОБНОВЛЕНИИ
 *   существующей карточки поле снимается — boolean → 0 (состояния «не
 *   задано» у такого поля нет: поле, в которое не писали, читается как N),
 *   текст и число → пустая строка; при СОЗДАНИИ новой карточки не пишется —
 *   снимать нечего. Иначе в карточке оставалось значение прошлого разбора;
 * - значение — пишется как есть.
 * Чек-лист, который не оценивался (итог null, ни одного ответа по пунктам,
 * текста модели нет), получает в поле разбора текст «Не оценивался» — и
 * при создании, и при обновлении (решение владельца 03.12.2026).
 *
 * ИЗВЕСТНЫЙ ОСТАТОК: множественные списки (riskFlags, competitors,
 * objectionCategories) так не снимаются — пустой список поле не трогает, в
 * карточке остаются значения прошлого разбора. Как снять множественный
 * список на портале, не проверено. Соответствие скрипту тоже не снимается
 * (решение владельца 18.11.2026, см. поле).
 */
export interface CallReportSmartItemInput {
    activityId: string;
    /** Звонок по лиду (entityType='lead'): нативная связь parentId1. */
    leadId?: number;
    companyId?: number;
    contactId?: number;
    callId?: string;
    callStartedAt?: Date | string;
    durationSec?: number;
    /** Направление звонка (из активности) — участвует в названии элемента. */
    callDirection?: 'incoming' | 'outgoing';
    managerId?: number;
    /** Код типа звонка (xmlId enum-значения из конфига). */
    callType?: string;
    productive?: boolean;
    interlocutorRole?: string;
    /** Специальность собеседника (бухгалтер/юрист/кадровик/…). */
    specialist?: string;
    sentiment?: string;
    nextStepSet?: boolean;
    nextStep?: string;
    nextStepDate?: string;
    priceDiscussed?: boolean;
    competitorMentioned?: boolean;
    competitors?: string[];
    objectionCategories?: string[];
    riskFlags?: string[];
    refusalCategory?: string;
    talkRatioPct?: number;
    questionsCount?: number;
    weightedScore?: number;
    /**
     * Соответствие скрипту, %; нет (скрипта в разборе не было) — поле
     * карточки не пишется: ни 0, ни затирания значения старой карточки
     * (решение владельца 18.11.2026).
     */
    scriptCompliance?: number;
    coachingPriority?: string;
    /** Методика разбора: «Название версия»; без методики — не пишется. */
    methodology?: string;
    /** Обязательных пунктов методики выполнено / применимо. */
    checkpointsDone?: number;
    checkpointsTotal?: number;
    /** Полных спиралей презентации (только при методике со спиралями). */
    spiralsFull?: number;
    /** Продвижение сделки по звонку 1–5 (ядро; null у типов без продвижения). */
    dealProgress?: number;
    /** Сработавшие ограничители оценки — названия через «; », ужато до <700 байт. */
    capsApplied?: string;
    transcriptionId?: string;
    /**
     * Диалог уже постится в таймлайн вызывающей стороной (intake с
     * размеченным dialog) — writer тогда НЕ дублирует транскрипт в
     * таймлайн при выбросе TRANSCRIPT_N из полей.
     */
    transcriptInTimeline?: boolean;
    /** Полный транскрипт — будет разложен кусками по TRANSCRIPT_N. */
    transcript?: string;
    summary?: string;
    resumeGigachat?: string;
    recomendationGigachat?: string;
    /**
     * Потребности выявлены. null — снять: «не оценивалось» (правило
     * холодного звонка cold_demo).
     */
    needsFound?: boolean | null;
    needs?: string;
    presentationDone?: boolean;
    /**
     * «Хвост» пройден после демонстрации (только презентация). null —
     * снять: чек-лист снят правилом показа или «не оценён» (обрыв связи).
     */
    hvostDone?: boolean | null;
    /** 5К закрыто: клиент/компания/коллеги/конкурент/критерии; null — снять. */
    fiveKDone?: boolean | null;
    /**
     * Разбор хвоста от AI — в поле пишется ужатым (<700 байт). null —
     * снять; «Хвост» не оценивался (итог null, ответов по пунктам нет) —
     * в поле «Не оценивался».
     */
    hvostAnalysis?: string | null;
    /** Разбор 5К от AI — в поле пишется ужатым; null — как у «Хвоста». */
    fiveKAnalysis?: string | null;
    /** Отчёт менеджера по хвосту из сделки-презентации (пишет сверка). */
    hvostManager?: string;
    /** Отчёт менеджера по 5К из сделки-презентации (пишет сверка). */
    fiveKManager?: string;
    /** Сверка AI ↔ менеджер: есть ли расхождение, пункты, объяснение. */
    auditMismatch?: boolean;
    auditPoints?: string;
    auditSummary?: string;
    /**
     * ПРИЧИНА ОТКАЗА, четыре слоя (решение владельца 08.09.2026):
     * что услышал AI в разговоре (пишет разбор), что зафиксировал менеджер
     * в полях карточки и записях отчётности, флаг «не зафиксирована» и
     * объяснение сверки. Поля менеджера система НЕ переписывает — только
     * фиксирует расхождение.
     */
    refusalReasonAi?: string;
    refusalReasonManager?: string;
    refusalMismatch?: boolean;
    refusalReasonNote?: string;
    /**
     * Пункты «Хвоста». null — снять все пять (чек-лист снят правилом
     * показа); пункт null — снять этот пункт; пункта нет — не трогать.
     */
    hvostSteps?: CallReportSmartHvostSteps | null;
    /** Пункты «5К» — как у «Хвоста»: null — снять все, пункт null — пункт. */
    fiveKItems?: CallReportSmartFiveKItems | null;
    /**
     * Проверка по регламенту (Фаза 3 rag-driven-analysis-plan.md):
     * считает штуки, а не «в целом хорошо» — сколько нарушений, сколько
     * пропущено пунктов скрипта, сколько неверных утверждений о продукте.
     */
    complianceDone?: boolean;
    complianceSeverity?: string;
    complianceViolations?: number;
    scriptMissed?: number;
    productFactErrors?: number;
    complianceSummary?: string;
    productsOffered?: string;
    objections?: string;
    objectionsHandling?: string;
    recommendations?: string;
    score?: number;
    scoreExplanation?: string;
    speechAnalysis?: string;
    employeeRecommendations?: string;
    sections?: CallReportSectionInput[];
    /**
     * Связи с воронками (id сделок).
     *
     * `mainDealId` — сделка воронки «ОП Основная», подтверждённая через
     * PortalModel (CallReportDealFamilyService). Она же идёт в НАТИВНУЮ
     * связь элемента `parentId{DEAL}`: решение владельца 08.09.2026 —
     * родителем элемента разбора может быть только сделка основной
     * воронки. Владелец звонка (дочерняя презентация, сделка чужой
     * воронки) в родители больше не подставляется, и если основной сделки
     * не нашлось — элемент остаётся БЕЗ связи со сделкой.
     */
    mainDealId?: number;
    presentationDealId?: number;
    xoDealId?: number;
    /** Привязка к элементам списков отчётности. */
    kpiItem?: CallReportListItemLink;
    historyItem?: CallReportListItemLink;
    relatedReports?: string;
    agentName?: string;
    agentVersion?: string;
}
