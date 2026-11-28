/**
 * Тексты разбора в результате проверки разбора на звонке: чтобы владелец мог
 * сравнить два разбора одного звонка (обычный и «по частям») с ТЕКСТАМИ
 * рядом, а не только оценки и цитаты. Состояние лежит в Redis как JSON.
 *
 * Все поля необязательные: пустая часть опускается, а не заменяется пустой
 * строкой. Коды наружу не отдаются — там, где у кода есть русская подпись
 * (исход, приоритет, вид шага, исход возражения, статус пункта, название
 * раздела), в тексте стоит подпись.
 */

/** Раздел разговора: название по-русски и все его тексты как в разборе. */
export interface AnalysisPreviewTextSection {
    /** Название раздела («Выявление потребностей»). */
    title: string;
    /** Разбор раздела. */
    analysis?: string;
    /** Совет менеджеру по разделу. */
    advice?: string;
    /** «Как было»: фраза менеджера из разговора. */
    asWas?: string;
    /** Слабые места раздела. */
    weaknesses?: string;
    /** «Как лучше»: варианты фраз. */
    alternatives?: string[];
    /** Дословная цитата, на которой стоит разбор раздела. */
    quote?: string;
}

/** Возражение клиента: формулировка, отработано ли, чем кончилось. */
export interface AnalysisPreviewTextObjection {
    /** Формулировка возражения. */
    objection: string;
    /** Отработано ли возражение; нет поля — разбор не ответил. */
    handled?: boolean;
    /** Как менеджер отработал (текст разбора). */
    handling?: string;
    /** Первая реакция менеджера русской подписью. */
    reaction?: string;
    /** Дословная цитата клиента. */
    quote?: string;
    /** Чем кончилось возражение русской подписью. */
    outcome?: string;
}

/** Следующий шаг по итогам разговора. */
export interface AnalysisPreviewTextNextStep {
    /** Назначен ли конкретный шаг. */
    set: boolean;
    /** Формулировка шага: что именно, кто делает. */
    description?: string;
    /** Дата шага как в разборе (YYYY-MM-DD). */
    date?: string;
    /** Время контакта, как прозвучало. */
    time?: string;
    /** Цель следующего контакта. */
    goal?: string;
    /** Что делает клиент до следующего контакта. */
    clientAction?: string;
    /** Что делает менеджер до следующего контакта. */
    managerAction?: string;
    /** Вид шага русской подписью. */
    kind?: string;
}

/** Пункт методики: название, статус словами и комментарий разбора. */
export interface AnalysisPreviewTextCheckpoint {
    title: string;
    /** Статус пункта русской подписью («выполнен», «пропущен»). */
    status: string;
    /** Комментарий разбора: дословная цитата-подтверждение пункта. */
    comment?: string;
}

/** Результат методики, если она применялась к разговору. */
export interface AnalysisPreviewTextMethodology {
    /** Название методики. */
    title?: string;
    checkpoints: AnalysisPreviewTextCheckpoint[];
}

/** Продвижение сделки по звонку: что было, что стало и почему. */
export interface AnalysisPreviewTextDealProgress {
    /** Оценка продвижения, 1–5. */
    score?: number;
    before?: string;
    after?: string;
    why?: string;
    whyNotHigher?: string;
}

/** Тексты одного разбора: всё, что в нём есть текстом. */
export interface AnalysisPreviewTextSet {
    /** Краткое резюме разговора. */
    summary?: string;
    /** Почему поставлена такая оценка. */
    scoreExplanation?: string;
    /** Рекомендации сотруднику одним текстом. */
    employeeRecommendations?: string;
    /** Рекомендации списком. */
    recommendations?: string[];
    /** Разбор речи менеджера. */
    speechAnalysis?: string;
    /** Разбор «хвоста» презентации. */
    hvostAnalysis?: string;
    /** Разбор блока 5К. */
    fiveKAnalysis?: string;
    /** Сверка отчёта менеджера с разговором. */
    reportComparison?: string;
    /** Причина отказа клиента словами. */
    refusalReason?: string;
    /** Приоритет коучинга русской подписью. */
    coachingPriority?: string;
    /** Исход разговора русской подписью. */
    outcome?: string;
    nextStep?: AnalysisPreviewTextNextStep;
    sections?: AnalysisPreviewTextSection[];
    objections?: AnalysisPreviewTextObjection[];
    methodology?: AnalysisPreviewTextMethodology;
    dealProgress?: AnalysisPreviewTextDealProgress;
}

/**
 * Тексты проверочного разбора и, если у звонка есть действующий разбор, —
 * его же тексты: «до» и «после» кладутся рядом.
 */
export interface AnalysisPreviewTexts {
    /** Проверочный разбор. */
    after: AnalysisPreviewTextSet;
    /** Действующий разбор; нет поля — действующего разбора нет или он пуст. */
    before?: AnalysisPreviewTextSet;
}
