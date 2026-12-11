import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsNumber,
    IsOptional,
    IsString,
    Matches,
    Max,
    MaxLength,
    Min,
    ValidateNested,
} from 'class-validator';
import {
    AI_LLM_PROVIDER_CODES,
    AI_LLM_TEMPERATURE_RANGE,
    AI_METHODOLOGY_CODE_PATTERN,
    AI_TRANSCRIPTION_MODES,
    AiLlmProviderCode,
    AiTranscriptionMode,
    PRESENTATION_STRICTNESS_LEVELS,
    PortalAiSettingsRecord,
    PortalAiSettingsUpdate,
    PresentationStrictnessLevel,
    SECRET_MASK,
    WEEKLY_REPORT_DELIVERY_MODES,
    WeeklyReportDeliveryMode,
} from '../portal-ai-settings.types';
import {
    PORTAL_ANALYSIS_RULE_CODES,
    type PortalAnalysisRuleCode,
} from '../portal-analysis-rules.types';
import { PortalTranscriptionRouteDto } from './portal-transcription-route.dto';

/**
 * Общее для всех полей: `null` = «на портале не задано», значение берётся
 * из глобальных настроек приложения. Поэтому у каждого поля `nullable: true`,
 * а не «дефолт» — дефолтов на уровне портала нет by design.
 */
export class PortalAiSettingsResponseDto implements PortalAiSettingsRecord {
    constructor(record: PortalAiSettingsRecord | null) {
        const source = record ?? ({} as Partial<PortalAiSettingsRecord>);
        this.enabled = source.enabled ?? null;
        this.deepAnalysisEnabled = source.deepAnalysisEnabled ?? null;
        this.createSmartEnabled = source.createSmartEnabled ?? null;
        this.classifyEnabled = source.classifyEnabled ?? null;
        this.salesOnly = source.salesOnly ?? null;
        this.minDurationSec = source.minDurationSec ?? null;
        this.windowHours = source.windowHours ?? null;
        this.maxPerRun = source.maxPerRun ?? null;
        this.staleMinutes = source.staleMinutes ?? null;
        this.llmModel = source.llmModel ?? null;
        this.deepAnalysisModel = source.deepAnalysisModel ?? null;
        this.scanIntervalMinutes = source.scanIntervalMinutes ?? null;
        this.nightScanIntervalMinutes = source.nightScanIntervalMinutes ?? null;
        this.nightStartHour = source.nightStartHour ?? null;
        this.nightEndHour = source.nightEndHour ?? null;
        this.lastScanAt = source.lastScanAt ?? null;
        this.allowedUserIds = source.allowedUserIds ?? null;
        this.irrelevantConfidence = source.irrelevantConfidence ?? null;
        this.revisorEnabled = source.revisorEnabled ?? null;
        this.presentationAuditEnabled = source.presentationAuditEnabled ?? null;
        this.presentationStrictness = source.presentationStrictness ?? null;
        this.methodologyCode = source.methodologyCode ?? null;
        this.weeklyReportEnabled = source.weeklyReportEnabled ?? null;
        this.weeklyReportRecipients = source.weeklyReportRecipients ?? null;
        this.weeklyReportFolderId = source.weeklyReportFolderId ?? null;
        this.weeklyReportDelivery = source.weeklyReportDelivery ?? null;
        this.complianceReviewEnabled = source.complianceReviewEnabled ?? null;
        this.ownOrgNames = source.ownOrgNames ?? null;
        this.speakerLabelsEnabled = source.speakerLabelsEnabled ?? null;
        this.analysisRules = source.analysisRules ?? null;
        this.llmProviderOrder = source.llmProviderOrder ?? null;
        this.llmTemperature = source.llmTemperature ?? null;
        this.transcriptionMode = source.transcriptionMode ?? null;
        this.whisperBaseUrl = source.whisperBaseUrl ?? null;
        this.whisperModel = source.whisperModel ?? null;
        // Секрет наружу не отдаём: маска показывает, что ключ задан.
        this.whisperApiKey = source.whisperApiKey ? SECRET_MASK : null;
        this.vibecodeTranscriptionModel =
            source.vibecodeTranscriptionModel ?? null;
        this.factsCatchupNightlyBudgetRub =
            source.factsCatchupNightlyBudgetRub ?? null;
        this.factsCatchupNightlyMaxCalls =
            source.factsCatchupNightlyMaxCalls ?? null;
        this.yandexMonthlyBudgetRub = source.yandexMonthlyBudgetRub ?? null;
        this.transcriptionRoute = source.transcriptionRoute ?? null;
    }

    @ApiProperty({
        description:
            'Обрабатывать ли звонки этого портала. Главный выключатель: ' +
            'при false портал не сканируется вообще.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    enabled: boolean | null;

    @ApiProperty({
        description:
            'Глубокий разбор звонка: 7 разделов с оценками, анализ речи, ' +
            'рекомендации. Самая дорогая часть конвейера.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    deepAnalysisEnabled: boolean | null;

    @ApiProperty({
        description:
            'Создавать элемент смарт-процесса «AI-анализ звонков» в Битриксе ' +
            'и писать разбор в таймлайн сделки (лида). При false карточка не ' +
            'создаётся и в таймлайн сделки разбор не пишется: разбор остаётся ' +
            'в нашей базе и в отчёте. null — по умолчанию (включено).',
        example: true,
        type: Boolean,
        nullable: true,
    })
    createSmartEnabled: boolean | null;

    @ApiProperty({
        description:
            'Определять тип звонка дешёвой моделью. От типа зависят критерии ' +
            'глубокого разбора, поэтому выключать не рекомендуется.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    classifyEnabled: boolean | null;

    @ApiProperty({
        description:
            'Анализировать только звонки менеджеров отдела продаж. ' +
            'При false берутся звонки всех сотрудников портала.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    salesOnly: boolean | null;

    @ApiProperty({
        description:
            'Минимальная длительность звонка для анализа, секунд. Короткие ' +
            'звонки и недозвоны разбирать нечего, а транскрибация платная.',
        example: 300,
        type: Number,
        nullable: true,
    })
    minDurationSec: number | null;

    @ApiProperty({
        description:
            'Окно поиска звонков назад, часов. Должно с запасом перекрывать ' +
            'интервал сканирования, иначе звонки будут теряться.',
        example: 25,
        type: Number,
        nullable: true,
    })
    windowHours: number | null;

    @ApiProperty({
        description:
            'Максимум звонков, отправляемых в обработку за один скан — ' +
            'защита бюджета транскрибации и моделей.',
        example: 10,
        type: Number,
        nullable: true,
    })
    maxPerRun: number | null;

    @ApiProperty({
        description:
            'Через сколько минут зависшая обработка считается сорвавшейся ' +
            'и звонок снова становится доступен для анализа.',
        example: 90,
        type: Number,
        nullable: true,
    })
    staleMinutes: number | null;

    @ApiProperty({
        description:
            'Модель контура резюме (резюме и рекомендации по звонку — поля ' +
            'RESUME_GIGACHAT / RECOMENDATION_GIGACHAT карточки): none — ' +
            'контур выключен (дефолт с 01.11.2026: глубокий разбор заполняет ' +
            'те же поля лучше), иначе gigachat / cloudru / openai / ollama.',
        example: 'none',
        type: String,
        nullable: true,
    })
    llmModel: string | null;

    @ApiProperty({
        description:
            'Модель VibeCode для глубокого разбора звонка (точное имя из ' +
            'каталога VibeCode). Здесь оправданна модель посильнее: именно ' +
            'она формирует оценки и рекомендации. Пусто — модель по ' +
            'умолчанию (bitrix/bitrixgpt-5.5).',
        example: 'bitrix/bitrixgpt-5.5',
        type: String,
        nullable: true,
    })
    deepAnalysisModel: string | null;

    @ApiProperty({
        description:
            'Как часто сканировать портал днём, минут. Планировщик тикает с ' +
            'фиксированной частотой и пропускает портал, пока его интервал не ' +
            'вышел, поэтому чаще собственного тика сканирования не будет.',
        example: 30,
        type: Number,
        nullable: true,
    })
    scanIntervalMinutes: number | null;

    @ApiProperty({
        description:
            'Как часто сканировать портал в ночные часы, минут. Основную ' +
            'работу дешевле и спокойнее выполнять ночью, а днём — реже.',
        example: 15,
        type: Number,
        nullable: true,
    })
    nightScanIntervalMinutes: number | null;

    @ApiProperty({
        description:
            'Начало ночного окна, час 0-23 по московскому времени ' +
            '(таймзону портал не хранит, все клиенты в РФ). Окно может ' +
            'пересекать полночь (например, с 22 до 6).',
        example: 22,
        type: Number,
        nullable: true,
    })
    nightStartHour: number | null;

    @ApiProperty({
        description: 'Конец ночного окна, час 0-23 по московскому времени.',
        example: 6,
        type: Number,
        nullable: true,
    })
    nightEndHour: number | null;

    @ApiProperty({
        description:
            'Когда портал сканировали в последний раз. Служебное поле, ' +
            'пишется планировщиком, снаружи не редактируется.',
        example: '2026-08-01T09:30:00.000Z',
        type: Date,
        nullable: true,
    })
    lastScanAt: Date | null;

    @ApiProperty({
        description:
            'ДЕМО-режим: bitrix-id сотрудников, чьи звонки анализируются. ' +
            'Пусто — весь отдел продаж портала.',
        example: [222, 323],
        type: [Number],
        nullable: true,
    })
    allowedUserIds: number[] | null;

    @ApiProperty({
        description:
            'Порог уверенности гейта нерелевантности (0..1): классификатор ' +
            'счёл разговор посторонним (сотрудник сам звонил в стороннюю ' +
            'организацию, личный, ошибочный) с уверенностью не ниже порога — ' +
            'анализ останавливается после дешёвой классификации, дорогие шаги ' +
            'не тратятся. Выше порог — гейт осторожнее. Пусто — 0.7.',
        example: 0.7,
        type: Number,
        nullable: true,
    })
    irrelevantConfidence: number | null;

    @ApiProperty({
        description:
            'Ночной РЕВИЗОР: раз в сутки сводит картину по каждой сделке/лиду ' +
            'с дневными разборами (невыполненные обещания, рекомендации по ' +
            'сделке, риски). Удваивает LLM-расход. Пусто — выключен.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    revisorEnabled: boolean | null;

    @ApiProperty({
        description:
            'Утренняя СВЕРКА ПО ПРЕЗЕНТАЦИЯМ (08:00 МСК): отчёт менеджера ' +
            '(«ОП Хвост», «ОП Пять К», комментарии сделки-презентации) ' +
            'сверяется с AI-разбором звонка; итог — в таймлайн смарт-элемента, ' +
            'при расхождении — в таймлайн сделки. Один LLM-запрос на ' +
            'презентацию. Пусто — выключена.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    presentationAuditEnabled: boolean | null;

    @ApiProperty({
        description:
            'Строгость определения ПРЕЗЕНТАЦИИ — влияет на тип звонка и ' +
            'всё вытекающее (поле «Презентация проведена», хвост/5К, ' +
            'утреннюю сверку). strict — только живой показ или предметный ' +
            'рассказ под задачи клиента; normal — плюс содержательный ' +
            'рассказ о продукте без привязки каждого инструмента к ' +
            'задачам; soft — любое содержательное обсуждение продукта. ' +
            '«Выслал демо» и мимолётное упоминание — не презентация ни на ' +
            'одном уровне. Пусто — strict.',
        enum: PRESENTATION_STRICTNESS_LEVELS,
        example: 'strict',
        nullable: true,
    })
    presentationStrictness: PresentationStrictnessLevel | null;

    @ApiProperty({
        description:
            'Код методики продаж, по которой разбираются звонки портала: ' +
            'чек-пункты, ограничители оценки и справочники поверх общего ядра ' +
            '(например, polyansky — встроенная методика Полянского; свои ' +
            'методики заводятся в разделе «Методики»). Пусто — методики нет, ' +
            'разбор идёт одним ядром.',
        example: 'polyansky',
        type: String,
        nullable: true,
    })
    methodologyCode: string | null;

    @ApiProperty({
        description:
            'Недельный Excel-отчёт по звонкам (пятница, 19:00 МСК): полные ' +
            'разборы, транскрипты и сверка с отчётами менеджеров — всё, что ' +
            'физически не помещается в карточку смарта.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    weeklyReportEnabled: boolean | null;

    @ApiProperty({
        description:
            'Получатели недельного отчёта — bitrix-id сотрудников. Каждому ' +
            'приходит уведомление со ссылкой на файл. Пусто — отчёт только ' +
            'кладётся на Диск портала.',
        example: [12, 25],
        type: [Number],
        nullable: true,
    })
    weeklyReportRecipients: number[] | null;

    @ApiProperty({
        description:
            'ID папки на Диске портала для файлов отчёта (например, папка ' +
            'рабочей группы «Продажи»). Пусто — папка приложения на Диске.',
        example: 4321,
        type: Number,
        nullable: true,
    })
    weeklyReportFolderId: number | null;

    @ApiProperty({
        description:
            'Как получателю приходит файл: chat — сообщением в личный чат с ' +
            'вложенным xlsx (по умолчанию), task — задачей с прикреплённым ' +
            'файлом, notify — уведомлением со ссылкой на Диск.',
        enum: WEEKLY_REPORT_DELIVERY_MODES,
        example: 'chat',
        nullable: true,
    })
    weeklyReportDelivery: WeeklyReportDeliveryMode | null;

    @ApiProperty({
        description:
            'Проверка звонка по документам компании после разбора: скрипт, ' +
            'регламент, фактчек продукта, методология презентации. ' +
            'Требует загруженных материалов и одного дополнительного ' +
            'дешёвого вызова модели на звонок.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    complianceReviewEnabled: boolean | null;

    @ApiProperty({
        description:
            'Названия НАШИХ организаций на этом портале: как менеджеры ' +
            'представляются клиенту («Альфа-центр», «Апрель»). Разбор ' +
            'считает представление одним из этих имён нормой и не снижает ' +
            'за него оценку. Пусто — прежнее поведение.',
        example: ['Альфа-центр', 'Апрель'],
        type: [String],
        nullable: true,
    })
    ownOrgNames: string[] | null;

    @ApiProperty({
        description:
            'Разметка говорящих перед глубоким разбором: модель подписывает ' +
            'реплики расшифровки «Менеджер» и «Клиент», и все проходы ' +
            'разбора видят, кто что сказал. Распознавание подписей не даёт. ' +
            'Дополнительные вызовы модели — один на каждые 150 реплик ' +
            '(обычно один на звонок), не больше 8 на расшифровку; размечаются ' +
            'только звонки, дошедшие до глубокого разбора, подписи ' +
            'сохраняются в расшифровке один раз. Выключить — разбор снова ' +
            'идёт без подписей, сохранённые не удаляются. null — выключена.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    speakerLabelsEnabled: boolean | null;

    @ApiProperty({
        description:
            'Правила разбора портала — поправки задания модели и разбора ' +
            'кодом поверх общей базовой оценки. cold_demo — холодный звонок ' +
            'и звонок под презентацию: цель — назначить показ (согласие ' +
            'клиента посмотреть систему и время показа), потребности не ' +
            'оцениваются — раздел «Выявление потребностей» неактуален, ' +
            'признак «потребности выявлены» — «не оценивалось». ' +
            'connection_lost — обрыв связи: пункты «Хвоста» и 5К, не ' +
            'выполненные к моменту обрыва, и итог чек-листа не оцениваются ' +
            '(«не оценивалось», а не «не выполнено»); прощание, «перезвоните ' +
            'позже», «я подумаю», отказ — не обрыв. agreed_step — итоги ' +
            'разговора: следующий шаг — только обоюдная договорённость ' +
            '(обещание менеджера «наберу» без названного времени и звонок ' +
            '«за обратной связью» даже с названным днём — не шаг; созвон — ' +
            '«перезвон с датой», а не «продвинут»), ' +
            'показ назначен, когда названы день и время совместного ' +
            'просмотра, «что предложили» — комплект и цена, а не показанное. ' +
            'client_story — контекст работы с клиентом: запись менеджера ' +
            'об этом звонке из «ОП История», хронология по связке сделок, ' +
            'был ли раньше показ и прошлые звонки связки — в определении ' +
            'типа звонка и в разборе (слова менеджера помечены как его ' +
            'слова). cold_single — один холодный звонок: тип «Звонок (цель — ' +
            'презентация)» не используется, такой звонок считается холодным ' +
            '(и у классификатора, и в разборе), а холодный называется ' +
            '«Холодный звонок», главное в нём — договориться о показе на ' +
            'конкретные день и время. no_question_norm — нормы числа ' +
            'вопросов менеджера нет: в задании разбора она «не нормируется», ' +
            'оценивается, что выяснено и что осталось выяснить; само число ' +
            'вопросов остаётся в разборе как факт. Метку правил в версиях ' +
            '(versions.rules) несёт разбор, в задании которого был блок ' +
            'правила; старые разборы не меняются. null — правил нет, разбор ' +
            'прежний.',
        example: ['cold_demo'],
        enum: PORTAL_ANALYSIS_RULE_CODES,
        isArray: true,
        nullable: true,
    })
    analysisRules: PortalAnalysisRuleCode[] | null;

    @ApiProperty({
        description:
            'Порядок провайдеров LLM для разборов портала, от основного к ' +
            'запасным: vibecode — VibeCode Битрикса (ключ портала), ' +
            'openai-compatible — свой или запасной OpenAI-совместимый ' +
            'сервис (ключи портала llmKey / llmBaseUrl / llmModelName либо ' +
            'общий запасной приложения), ai-rag — модели контура резюме ' +
            '(GigaChat и др.). Портал со своим ключом первым ставит ' +
            'openai-compatible и платит за токены сам. null — общий порядок ' +
            'приложения.',
        example: ['openai-compatible', 'vibecode'],
        enum: AI_LLM_PROVIDER_CODES,
        isArray: true,
        nullable: true,
    })
    llmProviderOrder: AiLlmProviderCode[] | null;

    @ApiProperty({
        description:
            'Температура модели в запросах разборов портала, от 0 до 2: чем ' +
            'ниже, тем повторяемее ответы (0 — один и тот же разбор при ' +
            'повторном прогоне чаще всего даёт те же вердикты). Уходит ' +
            'провайдерам vibecode и openai-compatible (ai-rag её не ' +
            'получает); провайдер, который параметр не принимает, получает ' +
            'запрос без него. null — температура не передаётся, действует ' +
            'значение провайдера по умолчанию.',
        example: 0.2,
        type: Number,
        minimum: AI_LLM_TEMPERATURE_RANGE.min,
        maximum: AI_LLM_TEMPERATURE_RANGE.max,
        nullable: true,
    })
    llmTemperature: number | null;

    @ApiProperty({
        description:
            'Транскрибатор портала: auto — по длительности (Яндекс для ' +
            'длинных, VibeCode для коротких), auto-whisper — та же развилка, ' +
            'но короткие идут в свой Whisper-совместимый сервис, ' +
            'yandex / vibecode / whisper — принудительно. null — режим ' +
            'приложения.',
        example: 'auto',
        enum: AI_TRANSCRIPTION_MODES,
        nullable: true,
    })
    transcriptionMode: AiTranscriptionMode | null;

    @ApiProperty({
        description:
            'Адрес Whisper-совместимого сервиса портала (OpenAI-совместимый ' +
            '/audio/transcriptions): свой сервер клиента, наш GPU или облако ' +
            'по ключу (OpenAI, Groq — через исходящий прокси). null — общий ' +
            'сервис приложения.',
        example: 'http://whisper.client.local:8000/v1',
        type: String,
        nullable: true,
    })
    whisperBaseUrl: string | null;

    @ApiProperty({
        description:
            'Модель Whisper-совместимого сервиса (у OpenAI — whisper-1, у ' +
            'Groq — whisper-large-v3-turbo); null — модель приложения.',
        example: 'Systran/faster-whisper-large-v3',
        type: String,
        nullable: true,
    })
    whisperModel: string | null;

    @ApiProperty({
        description:
            'Модель транскрибации VibeCode (поле model запроса к ИИ-роутеру). ' +
            'VibeCode распознаёт моделью bitrix/bitrixgpt-5.6-transcribe; ' +
            'null — модель приложения.',
        example: 'bitrix/bitrixgpt-5.6-transcribe',
        type: String,
        nullable: true,
    })
    vibecodeTranscriptionModel: string | null;

    @ApiProperty({
        description:
            'Лимит в рублях на одну ночь для ночного догона признаков в старых ' +
            'разборах (текущий и прошлый месяц); null или 0 — рублёвого лимита ' +
            'нет. Ночной догон идёт, если задан этот лимит или лимит в звонках.',
        example: 100,
        type: Number,
        nullable: true,
    })
    factsCatchupNightlyBudgetRub: number | null;

    @ApiProperty({
        description:
            'Лимит ночного догона признаков в звонках за одну ночь. Нужен, пока ' +
            'модели бесплатные и рублёвый лимит не срабатывает; null или 0 — ' +
            'лимита в звонках нет.',
        example: 200,
        type: Number,
        nullable: true,
    })
    factsCatchupNightlyMaxCalls: number | null;

    @ApiProperty({
        description:
            'Месячный лимит расхода на распознавание Яндексом, рублей. При ' +
            'достижении приходит сообщение в телеграм, маршрут распознавания не ' +
            'меняется; null или 0 — лимита нет.',
        example: 1500,
        type: Number,
        nullable: true,
    })
    yandexMonthlyBudgetRub: number | null;

    @ApiProperty({
        description:
            'Маршрут распознавания портала: кто распознаёт длинные и ' +
            'короткие звонки, кто запасной, кто «для скорости» и «для ' +
            'точности», и что сейчас важнее. Заданная роль важнее режима ' +
            'transcriptionMode; null — действует режим.',
        type: PortalTranscriptionRouteDto,
        nullable: true,
    })
    transcriptionRoute: PortalTranscriptionRouteDto | null;

    @ApiProperty({
        description:
            'Ключ Whisper-совместимого сервиса. В ответе — только маска ' +
            '«••••••», если ключ задан; сам ключ наружу не отдаётся.',
        example: '••••••',
        type: String,
        nullable: true,
    })
    whisperApiKey: string | null;
}

/**
 * Изменение настроек. Отсутствующее поле не трогается, явный `null`
 * сбрасывает значение на глобальное — так снимается «переопределение».
 */
export class UpdatePortalAiSettingsDto implements PortalAiSettingsUpdate {
    @ApiPropertyOptional({
        description: 'Обрабатывать ли звонки портала (главный выключатель).',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    enabled?: boolean | null;

    @ApiPropertyOptional({
        description: 'Глубокий разбор звонка (7 разделов, оценки, спич).',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    deepAnalysisEnabled?: boolean | null;

    @ApiPropertyOptional({
        description:
            'Создавать элемент смарт-процесса «AI-анализ звонков» и писать ' +
            'разбор в таймлайн сделки (лида). false — без карточки и записей ' +
            'в таймлайне, разбор только в нашей базе и в отчёте.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    createSmartEnabled?: boolean | null;

    @ApiPropertyOptional({
        description: 'Определять тип звонка дешёвой моделью.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    classifyEnabled?: boolean | null;

    @ApiPropertyOptional({
        description: 'Анализировать только менеджеров отдела продаж.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    salesOnly?: boolean | null;

    @ApiPropertyOptional({
        description: 'Минимальная длительность звонка для анализа, секунд.',
        example: 300,
        type: Number,
        minimum: 1,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    minDurationSec?: number | null;

    @ApiPropertyOptional({
        description: 'Окно поиска звонков назад, часов.',
        example: 25,
        type: Number,
        minimum: 1,
        maximum: 720,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(720)
    windowHours?: number | null;

    @ApiPropertyOptional({
        description: 'Максимум звонков в обработку за один скан.',
        example: 10,
        type: Number,
        minimum: 1,
        maximum: 500,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(500)
    maxPerRun?: number | null;

    @ApiPropertyOptional({
        description: 'Порог реанимации зависших обработок, минут.',
        example: 90,
        type: Number,
        minimum: 1,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    staleMinutes?: number | null;

    @ApiPropertyOptional({
        description:
            'Модель контура резюме: none — выключить (дефолт), иначе ' +
            'gigachat / cloudru / openai / ollama; null — сбросить на дефолт.',
        example: 'none',
        type: String,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    llmModel?: string | null;

    @ApiPropertyOptional({
        description:
            'Модель VibeCode для глубокого разбора звонка. Пусто — модель ' +
            'по умолчанию (bitrix/bitrixgpt-5.5).',
        example: 'bitrix/bitrixgpt-5.5',
        type: String,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    deepAnalysisModel?: string | null;

    @ApiPropertyOptional({
        description: 'Интервал сканирования портала днём, минут.',
        example: 30,
        type: Number,
        minimum: 1,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    scanIntervalMinutes?: number | null;

    @ApiPropertyOptional({
        description: 'Интервал сканирования портала ночью, минут.',
        example: 15,
        type: Number,
        minimum: 1,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    nightScanIntervalMinutes?: number | null;

    @ApiPropertyOptional({
        description: 'Начало ночного окна, час 0-23 по московскому времени.',
        example: 22,
        type: Number,
        minimum: 0,
        maximum: 23,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(23)
    nightStartHour?: number | null;

    @ApiPropertyOptional({
        description: 'Конец ночного окна, час 0-23 по московскому времени.',
        example: 6,
        type: Number,
        minimum: 0,
        maximum: 23,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(23)
    nightEndHour?: number | null;

    @ApiPropertyOptional({
        description:
            'ДЕМО-режим: bitrix-id сотрудников, чьи звонки анализируются. ' +
            'Пустой массив или null — весь отдел продаж.',
        example: [222, 323],
        type: [Number],
        nullable: true,
    })
    @IsOptional()
    @IsArray()
    @IsInt({ each: true })
    @Min(1, { each: true })
    allowedUserIds?: number[] | null;

    @ApiPropertyOptional({
        description:
            'Порог уверенности гейта нерелевантности, 0..1 (null — дефолт 0.7).',
        example: 0.7,
        type: Number,
        minimum: 0.05,
        maximum: 1,
        nullable: true,
    })
    @IsOptional()
    @IsNumber()
    @Min(0.05)
    @Max(1)
    irrelevantConfidence?: number | null;

    @ApiPropertyOptional({
        description: 'Ночной ревизор: свод по сущностям раз в сутки.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    revisorEnabled?: boolean | null;

    @ApiPropertyOptional({
        description: 'Утренняя сверка отчёта менеджера с разбором презентации.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    presentationAuditEnabled?: boolean | null;

    @ApiPropertyOptional({
        description:
            'Строгость определения презентации: strict (только показ или ' +
            'предметный рассказ под задачи клиента) / normal / soft. ' +
            'null — сбросить на strict.',
        enum: PRESENTATION_STRICTNESS_LEVELS,
        example: 'strict',
        nullable: true,
    })
    @IsOptional()
    @IsString()
    @IsIn(PRESENTATION_STRICTNESS_LEVELS as unknown as string[])
    presentationStrictness?: PresentationStrictnessLevel | null;

    @ApiPropertyOptional({
        description:
            'Код методики продаж (латиница, цифры, дефис), например ' +
            'polyansky. null — выключить методику, разбор одним ядром.',
        example: 'polyansky',
        type: String,
        nullable: true,
        pattern: AI_METHODOLOGY_CODE_PATTERN.source,
    })
    @IsOptional()
    @IsString()
    @Matches(AI_METHODOLOGY_CODE_PATTERN, {
        message:
            'methodologyCode: код методики — латиница, цифры и дефис, от 2 до 64 знаков',
    })
    methodologyCode?: string | null;

    @ApiPropertyOptional({
        description: 'Недельный Excel-отчёт по звонкам (пятница, 19:00 МСК).',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    weeklyReportEnabled?: boolean | null;

    @ApiPropertyOptional({
        description:
            'Получатели недельного отчёта — bitrix-id сотрудников ' +
            '(в интерфейсе вводятся через запятую).',
        example: [12, 25],
        type: [Number],
        nullable: true,
    })
    @IsOptional()
    @IsArray()
    @IsInt({ each: true })
    @Min(1, { each: true })
    weeklyReportRecipients?: number[] | null;

    @ApiPropertyOptional({
        description:
            'ID папки на Диске портала для файлов отчёта (папка рабочей ' +
            'группы). Пусто — папка приложения.',
        example: 4321,
        type: Number,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    weeklyReportFolderId?: number | null;

    @ApiPropertyOptional({
        description:
            'Способ доставки недельного отчёта: chat (файл в личный чат), ' +
            'task (задача с файлом), notify (уведомление со ссылкой). ' +
            'null — сбросить на chat.',
        enum: WEEKLY_REPORT_DELIVERY_MODES,
        example: 'chat',
        nullable: true,
    })
    @IsOptional()
    @IsString()
    @IsIn(WEEKLY_REPORT_DELIVERY_MODES as unknown as string[])
    weeklyReportDelivery?: WeeklyReportDeliveryMode | null;

    @ApiPropertyOptional({
        description:
            'Проверка звонка по документам компании (скрипт, регламент, ' +
            'фактчек продукта, методология презентации).',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    complianceReviewEnabled?: boolean | null;

    @ApiPropertyOptional({
        description:
            'Названия наших организаций (как менеджеры представляются ' +
            'клиенту). Пустой список или null — сбросить: разбор перестанет ' +
            'считать эти имена своими.',
        example: ['Альфа-центр', 'Апрель'],
        type: [String],
        nullable: true,
    })
    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    ownOrgNames?: string[] | null;

    @ApiPropertyOptional({
        description:
            'Разметка говорящих перед разбором (реплики подписываются ' +
            '«Менеджер» и «Клиент» коротким вызовом модели). null — сбросить: ' +
            'разметка выключена.',
        example: true,
        type: Boolean,
        nullable: true,
    })
    @IsOptional()
    @IsBoolean()
    speakerLabelsEnabled?: boolean | null;

    @ApiPropertyOptional({
        description:
            'Правила разбора портала (коды перечня: cold_demo — холодный ' +
            'звонок и звонок под презентацию: цель — назначить показ, ' +
            'потребности не оцениваются; connection_lost — обрыв связи: ' +
            'пункты «Хвоста» и 5К, не выполненные к моменту обрыва, не ' +
            'оцениваются; agreed_step — итоги разговора: шаг — только ' +
            'обоюдная договорённость, показ — названы день и время ' +
            'совместного просмотра, «что предложили» — комплект и цена; ' +
            'client_story — контекст работы с клиентом: запись менеджера о ' +
            'звонке, хронология по связке сделок и прошлые звонки связки — в ' +
            'определении типа и в разборе; cold_single — один холодный ' +
            'звонок: тип «Звонок (цель — презентация)» не используется, ' +
            'такой звонок считается холодным; no_question_norm — нормы ' +
            'числа вопросов менеджера нет: оценивается, что выяснено и что ' +
            'осталось выяснить). ' +
            'Действуют на новые разборы; уже разобранные ' +
            'звонки сами не переразбираются. Пустой список или null — ' +
            'сбросить: правил нет, разбор прежний.',
        example: ['cold_demo'],
        enum: PORTAL_ANALYSIS_RULE_CODES,
        isArray: true,
        nullable: true,
    })
    @IsOptional()
    @IsArray()
    @IsIn([...PORTAL_ANALYSIS_RULE_CODES], { each: true })
    analysisRules?: PortalAnalysisRuleCode[] | null;

    @ApiPropertyOptional({
        description:
            'Порядок провайдеров LLM портала от основного к запасным ' +
            '(vibecode, openai-compatible, ai-rag). Пустой список или null — ' +
            'сбросить на общий порядок приложения.',
        example: ['openai-compatible', 'vibecode'],
        enum: AI_LLM_PROVIDER_CODES,
        isArray: true,
        nullable: true,
    })
    @IsOptional()
    @IsArray()
    @IsIn(AI_LLM_PROVIDER_CODES as unknown as string[], { each: true })
    llmProviderOrder?: AiLlmProviderCode[] | null;

    @ApiPropertyOptional({
        description:
            'Температура модели в запросах разборов портала, от 0 до 2 ' +
            '(0 — самые повторяемые ответы). null — сбросить: температура ' +
            'не передаётся, как раньше.',
        example: 0.2,
        type: Number,
        minimum: AI_LLM_TEMPERATURE_RANGE.min,
        maximum: AI_LLM_TEMPERATURE_RANGE.max,
        nullable: true,
    })
    @IsOptional()
    @IsNumber({ allowNaN: false, allowInfinity: false })
    @Min(AI_LLM_TEMPERATURE_RANGE.min)
    @Max(AI_LLM_TEMPERATURE_RANGE.max)
    llmTemperature?: number | null;

    @ApiPropertyOptional({
        description:
            'Транскрибатор портала: auto, auto-whisper, yandex, vibecode или ' +
            'whisper. null — режим приложения.',
        example: 'whisper',
        enum: AI_TRANSCRIPTION_MODES,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    @IsIn(AI_TRANSCRIPTION_MODES as unknown as string[])
    transcriptionMode?: AiTranscriptionMode | null;

    @ApiPropertyOptional({
        description:
            'Адрес Whisper-совместимого сервиса портала (http:// или ' +
            'https://, без пробелов): свой сервер или облако по ключу. Пусто ' +
            'или null — общий сервис приложения.',
        example: 'http://whisper.client.local:8000/v1',
        type: String,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    whisperBaseUrl?: string | null;

    @ApiPropertyOptional({
        description:
            'Модель Whisper-совместимого сервиса (OpenAI — whisper-1, Groq — ' +
            'whisper-large-v3-turbo). Пусто или null — модель приложения.',
        example: 'Systran/faster-whisper-large-v3',
        type: String,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    whisperModel?: string | null;

    @ApiPropertyOptional({
        description:
            'Модель транскрибации VibeCode (поле model запроса к ИИ-роутеру), ' +
            'например bitrix/bitrixgpt-5.6-transcribe. Пусто или null — модель ' +
            'приложения.',
        example: 'bitrix/bitrixgpt-5.6-transcribe',
        type: String,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    vibecodeTranscriptionModel?: string | null;

    @ApiPropertyOptional({
        description:
            'Лимит в рублях на одну ночь для ночного догона признаков в старых ' +
            'разборах (текущий и прошлый месяц). Пусто, null или 0 — ночной ' +
            'догон выключен; полный переразбор — только кнопкой.',
        example: 100,
        type: Number,
        minimum: 0,
        maximum: 100000,
        nullable: true,
    })
    @IsOptional()
    @IsNumber()
    @Min(0)
    @Max(100000)
    factsCatchupNightlyBudgetRub?: number | null;

    @ApiPropertyOptional({
        description:
            'Лимит ночного догона признаков в звонках за одну ночь: догон ' +
            'останавливается, когда за ночь обработано столько звонков. Действует ' +
            'вместе с рублёвым лимитом или сам по себе. Пусто, null или 0 — ' +
            'лимита в звонках нет.',
        example: 200,
        type: Number,
        minimum: 0,
        maximum: 5000,
        nullable: true,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(5000)
    factsCatchupNightlyMaxCalls?: number | null;

    @ApiPropertyOptional({
        description:
            'Месячный лимит расхода на распознавание Яндексом, рублей. Когда ' +
            'портал дошёл до лимита, приходит одно сообщение в телеграм; маршрут ' +
            'распознавания не меняется. Пусто, null или 0 — лимита нет.',
        example: 1500,
        type: Number,
        minimum: 0,
        maximum: 1000000,
        nullable: true,
    })
    @IsOptional()
    @IsNumber()
    @Min(0)
    @Max(1000000)
    yandexMonthlyBudgetRub?: number | null;

    @ApiPropertyOptional({
        description:
            'Маршрут распознавания портала: кто распознаёт длинные и ' +
            'короткие звонки, кто запасной, кто «для скорости» и «для ' +
            'точности», и что сейчас важнее. Заданная роль важнее режима ' +
            'transcriptionMode. null или маршрут без ролей — сбросить на режим.',
        type: PortalTranscriptionRouteDto,
        nullable: true,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => PortalTranscriptionRouteDto)
    transcriptionRoute?: PortalTranscriptionRouteDto | null;

    @ApiPropertyOptional({
        description:
            'Ключ Whisper-совместимого сервиса: сохраняется зашифрованным. ' +
            'Маска «••••••» из ответа — оставить прежний ключ; пусто или ' +
            'null — убрать ключ.',
        example: 'sk-…',
        type: String,
        nullable: true,
    })
    @IsOptional()
    @IsString()
    whisperApiKey?: string | null;
}
