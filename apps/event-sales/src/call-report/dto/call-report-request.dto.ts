import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Max,
    Min,
} from 'class-validator';
import {
    WEEKLY_REPORT_DELIVERY_MODES,
    WeeklyReportDeliveryMode,
} from '@lib/portal-lib/store/ai-settings/portal-ai-settings.types';

/** Установка смарт-процесса «AI-анализ звонков» на портал. */
export class InstallCallReportSmartDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, на который устанавливается смарт-процесс. ' +
            'По нему PBXService выдаёт инстанс Bitrix с ключами доступа.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;
}

/** Ручной запуск скана звонков домена (наполнение до включения крона). */
export class ScanCallsDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, звонки которого сканируются.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Минимальная длительность звонка в секундах: короче — не анализируем ' +
            '(порог только отсекает, тип звонка не назначает). По умолчанию — ' +
            'минимум карты порогов портала: настройки AI-аналитики по типам, ' +
            'иначе прежняя настройка разбора, иначе 300 из реестра.',
        example: 300,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    minDurationSec?: number;

    @ApiPropertyOptional({
        description:
            'Окно поиска звонков назад в часах. По умолчанию из env ' +
            'CALL_REPORT_WINDOW_HOURS (25).',
        example: 25,
        type: Number,
        minimum: 1,
        maximum: 720,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(720)
    windowHours?: number;

    @ApiPropertyOptional({
        description:
            'Максимум звонков, поставленных в очередь за один скан — защита ' +
            'бюджета транскрибации. По умолчанию из env CALL_REPORT_MAX_PER_RUN (10). ' +
            'Постановка асинхронная (очередь CALL_REPORT), поэтому большие ' +
            'значения безопасны для HTTP — упираются только в бюджет.',
        example: 10,
        type: Number,
        minimum: 1,
        maximum: 500,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(500)
    maxPerRun?: number;

    @ApiPropertyOptional({
        description:
            'Только эти сотрудники (bitrix-id менеджеров портала) — ' +
            'асинхронный прогон одного/нескольких менеджеров за период ' +
            'без таймаутов синхронного analyze. Фильтр применяется поверх ' +
            'фильтра отдела продаж. Пусто — весь отдел продаж.',
        example: [35],
        type: [Number],
    })
    @IsOptional()
    @IsArray()
    @IsInt({ each: true })
    @Min(1, { each: true })
    userIds?: number[];

    @ApiPropertyOptional({
        description:
            'Потолок строк выборки телефонии за проход (защита от разноса ' +
            'пагинации). По умолчанию 2000. Поднимать имеет смысл только ' +
            'для догона по широкому окну БЕЗ фильтра сотрудников: когда ' +
            'список сотрудников задан, фильтр уходит в запрос Битрикса и ' +
            'потолок недостижим.',
        example: 5000,
        type: Number,
        minimum: 100,
        maximum: 20000,
    })
    @IsOptional()
    @IsInt()
    @Min(100)
    @Max(20000)
    maxRows?: number;

    @ApiPropertyOptional({
        description:
            'Создавать базовый элемент смарта «AI-анализ звонков» сразу после ' +
            'первичного анализа каждого звонка. Работа идёт в очереди, поэтому ' +
            'HTTP-таймаутов нет. Не задано — базового элемента нет, но карточку ' +
            'по сделке или лиду всё равно создаст глубокий разбор (если он ' +
            'включён на портале): ручной скан настройку портала «Создавать ' +
            'элемент смарта» не читает.',
        example: true,
        type: Boolean,
    })
    @IsOptional()
    @IsBoolean()
    createSmartItem?: boolean;

    @ApiPropertyOptional({
        description:
            'Смоук по образцу /analyze: не останавливать короткие звонки ' +
            'порогом длительности своего ТИПА после классификации (гейт ' +
            'А.1). Звонок, прошедший minDurationSec скана, идёт в полный ' +
            'разбор, смарт-элемент и глубокий разбор, даже если короче ' +
            'порога типа. Гейт нерелевантности остаётся. По умолчанию ' +
            'false; крон флаг не ставит (B12, решение 22.09.2026).',
        example: true,
        type: Boolean,
        default: false,
    })
    @IsOptional()
    @IsBoolean()
    ignoreDurationGate?: boolean;
}

/**
 * Ручной запуск анализа звонков (смоук/отладка). Два режима:
 *
 * 1. Прямой — задан activityId (dealId опционален: без него сделка
 *    определяется по владельцу активности).
 * 2. Подбор — activityId нет: звонки ищутся в voximplant-статистике.
 *    Обязателен хотя бы один из dealId / userId; limit — сколько
 *    последних записей взять, maxDurationSec — не длиннее.
 */
export class AnalyzeCallDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'ID активности-звонка в CRM (crm.activity) — прямой режим. ' +
            'Не задан — включается режим подбора по dealId/userId.',
        example: 781614,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    activityId?: number;

    @ApiPropertyOptional({
        description:
            'ID сделки. В прямом режиме опционален (определяется по ' +
            'активности); в режиме подбора — фильтр «звонки этой сделки». ' +
            'Без activityId и dealId обязателен userId.',
        example: 12345,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    dealId?: number;

    @ApiPropertyOptional({
        description:
            'Bitrix-id менеджера НА ЭТОМ ПОРТАЛЕ (не id из нашей БД) — ' +
            'режим подбора: последние звонки этого менеджера ' +
            '(voximplant PORTAL_USER_ID). НЕ передан вместе с dealId и ' +
            'activityId — включается режим department: менеджеры берутся ' +
            'автоматически из отдела продаж портала (bx-department), их ' +
            'список возвращается в salesUserIds.',
        example: 7,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    userId?: number;

    @ApiPropertyOptional({
        description:
            'Режим подбора: сколько последних подходящих записей взять ' +
            'и проанализировать. По умолчанию 1. ВНИМАНИЕ: звонки ' +
            'обрабатываются синхронно и по очереди (транскрибация + LLM — ' +
            'минуты на звонок), поэтому значения больше ~10 реально ' +
            'применимы только при прямом вызове без прокси-таймаута; для ' +
            'массовых прогонов за день используйте асинхронный ' +
            'POST /call-report/scan.',
        example: 1,
        type: Number,
        minimum: 1,
        maximum: 500,
        default: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(500)
    limit?: number;

    @ApiPropertyOptional({
        description:
            'Режим подбора: брать только записи длительностью НЕ БОЛЕЕ, сек.',
        example: 900,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    maxDurationSec?: number;

    @ApiPropertyOptional({
        description:
            'Режим подбора: минимальная длительность записи, сек. ' +
            'По умолчанию 0 (в отличие от cron-скана порог не применяется — ' +
            'смоук должен уметь взять и короткий звонок).',
        example: 60,
        type: Number,
        minimum: 0,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    minDurationSec?: number;

    @ApiPropertyOptional({
        description:
            'Режим подбора: окно поиска назад в часах. По умолчанию 168 (неделя).',
        example: 168,
        type: Number,
        minimum: 1,
        maximum: 720,
        default: 168,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(720)
    windowHours?: number;

    @ApiPropertyOptional({
        description:
            'Прямой режим: длительность звонка в секундах — влияет на выбор ' +
            'транскрибатора (длинные → Yandex, короткие → VibeCode). ' +
            'В режиме подбора длительность берётся из voximplant.',
        example: 720,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    durationSec?: number;

    @ApiPropertyOptional({
        description:
            'ПОЛНЫЙ FLOW одним вызовом: после конвейера создать БАЗОВЫЙ ' +
            'элемент смарта «AI-анализ звонков» (связи сделка/лид/компания/' +
            'контакт/менеджер, транскрипт, gigachat-резюме, тип звонка, ' +
            'запись разговора с плеером в таймлайне). Глубокие поля анализа ' +
            'позже дополнит агент — тот же элемент, без дублей (upsert по ' +
            'xmlId). По умолчанию false — смарт создаёт только агент.',
        example: true,
        type: Boolean,
        default: false,
    })
    @IsOptional()
    @IsBoolean()
    createSmartItem?: boolean;
}

/** Ручной запуск ночной ревизии домена (смоук Фазы 3 на ограниченных данных). */
export class ReviseCallsDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, по сущностям которого выполняется ревизия.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Окно ревизии назад в часах: берутся сущности, у которых за это ' +
            'время появились разборы звонков. По умолчанию из env ' +
            'CALL_REPORT_REVISOR_WINDOW_HOURS (24).',
        example: 24,
        type: Number,
        minimum: 1,
        maximum: 720,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(720)
    windowHours?: number;

    @ApiPropertyOptional({
        description:
            'Максимум сущностей (сделок/лидов) за один прогон — защита ' +
            'LLM-бюджета: на каждую сущность уходит один запрос-ревизия. ' +
            'По умолчанию из env CALL_REPORT_REVISOR_MAX_ENTITIES (20).',
        example: 5,
        type: Number,
        minimum: 1,
        maximum: 200,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(200)
    maxEntities?: number;
}

/** Ручной запуск сверки по презентациям (смоук Фазы 4). */
export class PresentationAuditRequestDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, по презентациям которого идёт сверка.',
        example: 'gsr.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Окно назад в часах: сверяются разборы презентаций/решений за ' +
            'этот период. По умолчанию 30 (вчерашний день с запасом).',
        example: 30,
        type: Number,
        minimum: 1,
        maximum: 720,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(720)
    windowHours?: number;

    @ApiPropertyOptional({
        description:
            'Максимум презентаций за прогон (один LLM-запрос на каждую). ' +
            'По умолчанию 20.',
        example: 5,
        type: Number,
        minimum: 1,
        maximum: 200,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(200)
    maxEntities?: number;
}

/** Запрос план-факта по презентациям (ручной запуск). */
export class PresentationPlanFactRequestDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, по планам презентаций которого идёт проверка.',
        example: 'gsr.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Окно назад в часах: берутся планы презентаций (записи КПИ ' +
            '«Презентация / План») с датой события за этот период. ' +
            'По умолчанию 30 (вчерашний день с запасом).',
        example: 30,
        type: Number,
        minimum: 1,
        maximum: 720,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(720)
    windowHours?: number;
}

/** Ручной запуск недельного Excel-отчёта по звонкам. */
export class CallReportWeeklyRequestDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, по звонкам которого собирается отчёт.',
        example: 'alfacentr.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Глубина отчёта в днях: сколько дней назад от текущего момента ' +
            'брать разобранные звонки. По умолчанию 7 (рабочая неделя).',
        example: 7,
        type: Number,
        minimum: 1,
        maximum: 92,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(92)
    days?: number;

    @ApiPropertyOptional({
        description:
            'Кому отправить ВМЕСТО получателей из настроек портала — ' +
            'bitrix-id сотрудников. Для теста: укажи свой id, и отчёт ' +
            'придёт только тебе, настройки портала не изменятся. ' +
            'Пусто — получатели из настроек.',
        example: [622],
        type: [Number],
    })
    @IsOptional()
    @IsArray()
    @IsInt({ each: true })
    @Min(1, { each: true })
    recipients?: number[];

    @ApiPropertyOptional({
        description:
            'Способ доставки ВМЕСТО заданного в настройках: chat — файл ' +
            'сообщением в личный чат, task — задача с прикреплённым файлом, ' +
            'notify — уведомление со ссылкой. Пусто — способ из настроек ' +
            '(по умолчанию chat).',
        enum: WEEKLY_REPORT_DELIVERY_MODES,
        example: 'chat',
    })
    @IsOptional()
    @IsString()
    @IsIn(WEEKLY_REPORT_DELIVERY_MODES as unknown as string[])
    delivery?: WeeklyReportDeliveryMode;
}

/** Статистика типов звонков за период — цифры для калибровки классификатора. */
export class CallTypeStatsRequestDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24.',
        example: 'alfacentr.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Глубина выборки в днях от текущего момента. По умолчанию 30.',
        example: 30,
        type: Number,
        minimum: 1,
        maximum: 366,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(366)
    days?: number;
}
