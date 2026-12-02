/**
 * Настройки AI-отчётности по звонкам на портал.
 *
 * КЛЮЧЕВОЙ ИНВАРИАНТ: `null` в любом поле означает «на портале не задано»,
 * и действует значение по умолчанию. Поэтому тип насквозь nullable, а
 * смысловых дефолтов здесь нет — они живут в резолверах: настройки
 * конвейера разбора склеивает с дефолтами кода CallReportSettingsService
 * (event-sales; env-слоя у них нет с 04.08.2026), маршрут распознавания —
 * с общим env приложения (call-lib, transcription-prefs.util).
 *
 * Имена полей совпадают с полями Prisma-модели `PortalAiSettings`
 * (в БД — snake_case через @map).
 */
import type { PortalAnalysisRuleCode } from './portal-analysis-rules.types';
import type { PortalTranscriptionRoute } from './portal-transcription-route.types';

/**
 * Значение `llmModel`, выключающее первичный анализ контура резюме (резюме и
 * рекомендации по звонку — поля RESUME_GIGACHAT / RECOMENDATION_GIGACHAT
 * карточки). Решение владельца 01.11.2026: глубокий разбор заполняет те же
 * поля лучше, поэтому это дефолт конвейера; модель контура включается на
 * портале явно.
 */
export const AI_FIRST_PASS_DISABLED = 'none';

export interface PortalAiSettingsRecord {
    /** Обрабатывать ли звонки этого портала вообще (главный выключатель). */
    enabled: boolean | null;
    /** Глубокий разбор: 7 разделов, спич, оценки. */
    deepAnalysisEnabled: boolean | null;
    /**
     * Создавать элемент смарт-процесса «AI-анализ звонков» и писать разбор в
     * таймлайн сделки (лида). false — ни карточки, ни записей в таймлайне:
     * разбор только в нашей базе и в отчёте. null — по умолчанию (включено).
     */
    createSmartEnabled: boolean | null;
    /** Дешёвая классификация типа звонка. */
    classifyEnabled: boolean | null;
    /** Анализировать только менеджеров отдела продаж. */
    salesOnly: boolean | null;

    /** Минимальная длительность звонка для анализа, сек. */
    minDurationSec: number | null;
    /** Окно поиска звонков назад, часов. */
    windowHours: number | null;
    /** Максимум звонков в очередь за один скан. */
    maxPerRun: number | null;
    /** Порог реанимации зависших обработок, минут. */
    staleMinutes: number | null;

    /** Модель первичного анализа (резюме и рекомендации). */
    llmModel: string | null;
    /** Модель глубокого разбора звонка. */
    deepAnalysisModel: string | null;

    /**
     * Интервал сканирования портала в дневные часы, минут. Крон тикает с
     * фиксированной частотой, а портал пропускается, пока с lastScanAt не
     * прошло этого интервала — чаще самого тика всё равно не выйдет.
     */
    scanIntervalMinutes: number | null;
    /** Интервал в ночные часы (основная работа дешевле ночью). */
    nightScanIntervalMinutes: number | null;
    /** Начало ночного окна, час 0-23 по московскому времени. */
    nightStartHour: number | null;
    /** Конец ночного окна, час 0-23. Окно может пересекать полночь. */
    nightEndHour: number | null;
    /** Когда портал сканировали в последний раз (пишет планировщик). */
    lastScanAt: Date | null;

    /** ДЕМО-режим: bitrix-id сотрудников, чьи звонки анализируем. */
    allowedUserIds: number[] | null;

    // --- Параметры из JSON-колонки `settings` (добавляются без миграции) ---

    /**
     * Порог уверенности гейта нерелевантности (0..1): классификатор счёл
     * разговор посторонним с confidence >= порога → анализ останавливается
     * после дешёвой классификации. NULL — дефолт кода (0.7).
     */
    irrelevantConfidence: number | null;
    /**
     * Ночной РЕВИЗОР (свод по сделкам/лидам за день). NULL — выключен:
     * ревизия удваивает LLM-расход и включается сознательно.
     */
    revisorEnabled: boolean | null;
    /**
     * Утренняя СВЕРКА ПО ПРЕЗЕНТАЦИЯМ: отчёт менеджера («ОП Хвост»,
     * «ОП Пять К», комментарии) против AI-разбора звонка. NULL — выключена.
     */
    presentationAuditEnabled: boolean | null;
    /**
     * Строгость определения ПРЕЗЕНТАЦИИ (тип звонка и всё вытекающее:
     * presentationDone, хвост/5К, сверка): strict — только показ или
     * предметный рассказ под задачи клиента; normal — плюс содержательный
     * рассказ о продукте без привязки каждого инструмента к задачам;
     * soft — любое содержательное обсуждение продукта. NULL — strict.
     */
    presentationStrictness: PresentationStrictnessLevel | null;
    /**
     * Код МЕТОДИКИ продаж (таблица ai_methodologies или встроенная,
     * например polyansky): чек-пункты, ограничители и справочники поверх
     * общего ядра разбора. NULL — методики нет, разбор идёт одним ядром
     * (решение владельца 01.11.2026: методика по умолчанию не включается).
     */
    methodologyCode: string | null;
    /**
     * Недельный EXCEL-отчёт по звонкам (пятница вечером): всё, что не
     * помещается в карточку смарта — полные разборы, транскрипты, сверка
     * с отчётами менеджеров. NULL — выключен.
     */
    weeklyReportEnabled: boolean | null;
    /**
     * Получатели недельного отчёта: bitrix-id сотрудников (в админке
     * вводятся через запятую). Пусто — отчёт собирается, но не рассылается
     * (лежит на Диске портала).
     */
    weeklyReportRecipients: number[] | null;
    /**
     * ID папки на Диске портала, куда класть файл (папка группы «Продажи»
     * и т.п.). NULL — папка приложения на Диске.
     */
    weeklyReportFolderId: number | null;
    /**
     * Как получателю приходит файл: chat — сообщением в личный чат с
     * вложенным xlsx (по умолчанию); task — задачей с прикреплённым
     * файлом; notify — уведомлением со ссылкой на Диск.
     */
    weeklyReportDelivery: WeeklyReportDeliveryMode | null;
    /**
     * ПРОВЕРКА ПО ДОКУМЕНТАМ КОМПАНИИ после разбора (Фаза 3 плана
     * rag-driven-analysis-plan.md): скрипт, регламент, фактчек продукта,
     * методология презентации. NULL — выключена (лишний вызов модели).
     */
    complianceReviewEnabled: boolean | null;
    /**
     * НАЗВАНИЯ НАШИХ ОРГАНИЗАЦИЙ на этом портале: как менеджеры называют
     * СВОЮ компанию клиенту («Альфа-центр», «Апрель», домен почты).
     *
     * Зачем: все клиенты продукта — партнёры Гаранта и представляются
     * по-разному. Разбор, не знавший этих имён, читал их как ЧУЖОЙ бренд
     * и снижал за это оценку (прод alfacentr 08.09.2026). Список уходит в
     * паспорт звонка и в промпты явной формулировкой «это МЫ».
     *
     * NULL или пустой список — прежнее поведение: в промпте не появляется
     * ни строчки, портал без настройки ничего не теряет.
     */
    ownOrgNames: string[] | null;
    /**
     * РАЗМЕТКА ГОВОРЯЩИХ перед разбором: короткий вызов модели подписывает
     * реплики расшифровки «Менеджер» / «Клиент», и все проходы разбора видят,
     * кто что сказал. Распознавание подписей не даёт — без разметки модель
     * угадывает сама и путает стороны (прод 01.12.2026: вопрос менеджера ушёл
     * в «неотвеченный вопрос клиента»). NULL — выключена (лишний вызов модели
     * на звонок).
     */
    speakerLabelsEnabled: boolean | null;
    /**
     * ПРАВИЛА РАЗБОРА портала (02.12.2026): коды из
     * PORTAL_ANALYSIS_RULE_CODES — поправки задания модели и разбора кодом
     * поверх базовой оценки (portal-analysis-rules.types). Разбор с правилами
     * несёт их метку в `versions.rules`. NULL — правил нет: задание и разбор
     * прежние.
     */
    analysisRules: PortalAnalysisRuleCode[] | null;

    // --- Провайдеры AI на портал (план устойчивости к провайдерам 29.10.2026) ---

    /**
     * ПОРЯДОК ПРОВАЙДЕРОВ LLM для разборов этого портала (шлюз
     * @lib/llm-gateway): коды из AI_LLM_PROVIDER_CODES от основного к
     * запасным. Портал со своим ключом (llmKey / llmBaseUrl / llmModelName в
     * ключах портала) считает разборы у себя и платит за токены сам:
     * ['openai-compatible', 'vibecode']. NULL — общий порядок приложения
     * (env LLM_PROVIDER_ORDER).
     */
    llmProviderOrder: AiLlmProviderCode[] | null;
    /**
     * ТЕМПЕРАТУРА МОДЕЛИ в запросах разборов портала (шлюз @lib/llm-gateway),
     * AI_LLM_TEMPERATURE_RANGE: 0 — самые повторяемые ответы. Два одинаковых
     * прогона без неё разошлись в 20 % вердиктов (01.12.2026): запросы шли с
     * температурой поставщика по умолчанию. Поставщик, отказавший параметру,
     * получает запрос без него. Живёт в JSON `settings` (без миграции).
     * NULL — параметр не шлётся, как раньше.
     */
    llmTemperature: number | null;
    /**
     * ТРАНСКРИБАТОР портала: auto — по длительности (Яндекс длинные,
     * VibeCode короткие), yandex / vibecode / whisper — принудительно.
     * NULL — режим приложения (env TRANSCRIPTION_PROVIDER).
     */
    transcriptionMode: AiTranscriptionMode | null;
    /**
     * СВОЙ WHISPER портала: адрес OpenAI-совместимого /audio/transcriptions
     * (сервер клиента или наш GPU, выделенный порталу). NULL — общий Whisper
     * приложения (env TRANSCRIPTION_WHISPER_*).
     */
    whisperBaseUrl: string | null;
    /** Модель своего Whisper; NULL — модель приложения. */
    whisperModel: string | null;
    /**
     * Ключ своего Whisper. В БД — зашифрованным (как ключи портала), наружу
     * отдаётся маской SECRET_MASK; маска в обновлении означает «не трогать».
     */
    whisperApiKey: string | null;
    /**
     * МОДЕЛЬ ТРАНСКРИБАЦИИ VIBECODE (поле `model` в /audio/transcriptions
     * ИИ-роутера): с 16.11.2026 Whisper уходит с платформы, запросы без
     * модели идут в bitrix/bitrixgpt-5.6-transcribe. NULL — модель
     * приложения (константа клиента VibeCode).
     */
    vibecodeTranscriptionModel: string | null;
    /**
     * МАРШРУТ РАСПОЗНАВАНИЯ: кто распознаёт длинные и короткие звонки, кто
     * запасной, кто «для скорости» и «для точности» — см.
     * portal-transcription-route.types. Заданная роль важнее режима
     * `transcriptionMode`. NULL — действует режим.
     */
    transcriptionRoute: PortalTranscriptionRoute | null;
    /**
     * НОЧНОЙ ДОГОН ФАКТОВ v3.1 (этап B6): лимит в рублях на одну ночь для
     * догона признаков в старых разборах текущего и прошлого месяца.
     * NULL или 0 — ночной догон выключен; полный переразбор — только кнопкой.
     */
    factsCatchupNightlyBudgetRub: number | null;
    /**
     * Лимит ночного догона признаков в ЗВОНКАХ за ночь (16.11.2026): модели
     * VibeCode бесплатные, рублёвый лимит при нулевой цене не срабатывает.
     * Действует вместе с рублёвым или сам по себе; NULL или 0 — не задан.
     */
    factsCatchupNightlyMaxCalls: number | null;
    /**
     * Месячный лимит расхода на распознавание Яндексом, рублей (16.11.2026).
     * Только оповещение: при достижении приходит сообщение в телеграм,
     * маршрут распознавания не меняется. NULL или 0 — лимита нет.
     */
    yandexMonthlyBudgetRub: number | null;
}

/**
 * Коды провайдеров шлюза LLM — дубль LLM_PROVIDER_CODES из @lib/llm-gateway:
 * шлюз зависит от этой библиотеки, обратная зависимость — цикл. Паритет
 * держит спека шлюза.
 */
export const AI_LLM_PROVIDER_CODES = [
    'vibecode',
    'openai-compatible',
    'ai-rag',
] as const;
export type AiLlmProviderCode = (typeof AI_LLM_PROVIDER_CODES)[number];

/**
 * Допустимая температура модели (`llmTemperature`, поле `temperature` ручки
 * «любой промпт»): OpenAI-совместимые API принимают 0–2.
 */
export const AI_LLM_TEMPERATURE_RANGE = { min: 0, max: 2 } as const;

/** Температура в допустимых границах: конечное число от min до max. */
export const isAiLlmTemperature = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= AI_LLM_TEMPERATURE_RANGE.min &&
    value <= AI_LLM_TEMPERATURE_RANGE.max;

/**
 * Режимы транскрибации — дубль TRANSCRIPTION_ROUTER_MODES из @lib/call-lib
 * (та же причина); паритет держит спека роутера.
 */
export const AI_TRANSCRIPTION_MODES = [
    'auto',
    'auto-whisper',
    'yandex',
    'vibecode',
    'whisper',
] as const;
export type AiTranscriptionMode = (typeof AI_TRANSCRIPTION_MODES)[number];

/** Чем подменяется секрет в ответах API; пришла маска в обновлении — значение не трогаем. */
export const SECRET_MASK = '••••••';

/** Способы доставки недельного отчёта (runtime-константа для DTO). */
export const WEEKLY_REPORT_DELIVERY_MODES = ['chat', 'task', 'notify'] as const;
export type WeeklyReportDeliveryMode =
    (typeof WEEKLY_REPORT_DELIVERY_MODES)[number];

/** Код методики продаж: латиница, цифры, дефис; 2–64 знака (runtime-константа для DTO и валидатора конфига). */
export const AI_METHODOLOGY_CODE_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;

/** Уровни строгости определения презентации (runtime-константа для DTO). */
export const PRESENTATION_STRICTNESS_LEVELS = [
    'strict',
    'normal',
    'soft',
] as const;
export type PresentationStrictnessLevel =
    (typeof PRESENTATION_STRICTNESS_LEVELS)[number];

/**
 * Частичное обновление настроек из админки. Отсутствие поля означает
 * «не трогать», явный `null` — «сбросить на глобальное значение».
 * Служебные поля (lastScanAt) снаружи не редактируются.
 */
export type PortalAiSettingsUpdate = Partial<
    Omit<PortalAiSettingsRecord, 'lastScanAt'>
>;

/** Пустой набор: ни одна настройка не задана — действуют дефолты кода. */
export const EMPTY_PORTAL_AI_SETTINGS: PortalAiSettingsRecord = {
    enabled: null,
    deepAnalysisEnabled: null,
    createSmartEnabled: null,
    classifyEnabled: null,
    salesOnly: null,
    minDurationSec: null,
    windowHours: null,
    maxPerRun: null,
    staleMinutes: null,
    llmModel: null,
    deepAnalysisModel: null,
    scanIntervalMinutes: null,
    nightScanIntervalMinutes: null,
    nightStartHour: null,
    nightEndHour: null,
    lastScanAt: null,
    allowedUserIds: null,
    irrelevantConfidence: null,
    revisorEnabled: null,
    presentationAuditEnabled: null,
    presentationStrictness: null,
    methodologyCode: null,
    weeklyReportEnabled: null,
    weeklyReportRecipients: null,
    weeklyReportFolderId: null,
    weeklyReportDelivery: null,
    complianceReviewEnabled: null,
    ownOrgNames: null,
    speakerLabelsEnabled: null,
    analysisRules: null,
    llmProviderOrder: null,
    llmTemperature: null,
    transcriptionMode: null,
    whisperBaseUrl: null,
    whisperModel: null,
    whisperApiKey: null,
    vibecodeTranscriptionModel: null,
    transcriptionRoute: null,
    factsCatchupNightlyBudgetRub: null,
    factsCatchupNightlyMaxCalls: null,
    yandexMonthlyBudgetRub: null,
};

/** Настройки портала вместе с его идентификацией — для обхода в кроне. */
export interface PortalAiSettingsWithDomain extends PortalAiSettingsRecord {
    portalId: number;
    domain: string;
}
