import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsIn,
    IsOptional,
    IsString,
    Matches,
    ValidateNested,
} from 'class-validator';
import { BXUserDto } from '../../shared/dto/bx-user.dto';
import {
    KPI_DIGEST_PERIOD_KINDS,
    KpiDigestPeriodKind,
} from '../constants/digest.const';
import {
    KPI_DIGEST_PRESENTATIONS_MODE,
    KPI_DIGEST_PRESENTATIONS_MODES,
    type KpiDigestPresentationsMode,
} from '../constants/digest-presentations-mode.const';

/**
 * Фильтры дневного дайджеста. Период задаётся одной датой: партиция дня
 * собирается по ВСЕМУ порталу, departament лишь отбирает строки ответа
 * и задаёт ключ дедупликации job'а.
 */
export class KpiDigestFiltersDto {
    @ApiProperty({
        description:
            'Вид периода. Пока поддерживается только day; остальные виды ' +
            'появятся без смены контракта.',
        enum: KPI_DIGEST_PERIOD_KINDS,
        example: 'day',
    })
    @IsIn(KPI_DIGEST_PERIOD_KINDS)
    kind: KpiDigestPeriodKind;

    @ApiProperty({
        description: 'День дайджеста в формате YYYY-MM-DD (дата портала).',
        type: String,
        example: '2026-10-14',
    })
    @IsString()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, {
        message: 'date: ожидается YYYY-MM-DD',
    })
    date: string;

    @ApiProperty({
        description:
            'Сотрудники, по которым нужны строки дайджеста (имена берутся ' +
            'отсюда). Сводка «по всем» считается по всему порталу.',
        type: [BXUserDto],
    })
    @ValidateNested({ each: true })
    @Type(() => BXUserDto)
    @IsArray()
    departament: BXUserDto[];
}

export class KpiDigestRequestDto {
    @ApiProperty({
        description:
            'Домен портала Битрикс24, по которому PBXService выдаёт инстанс API.',
        type: String,
        example: 'example.bitrix24.ru',
    })
    @IsString()
    domain: string;

    @ApiProperty({
        description: 'Фильтры дайджеста: вид периода, дата, сотрудники.',
        type: KpiDigestFiltersDto,
    })
    @ValidateNested()
    @Type(() => KpiDigestFiltersDto)
    filters: KpiDigestFiltersDto;

    @ApiPropertyOptional({
        description:
            'ID WebSocket-соединения — на него адресно придут события ' +
            'kpi-report:digest:done / :error (и :partial при progressive). ' +
            'Без socketId работает поллинг (повторный POST до status ready).',
        type: String,
        example: 'H4tbA2vBQ1e6bBv-AAAB',
    })
    @IsOptional()
    @IsString()
    socketId?: string;

    @ApiPropertyOptional({
        description:
            'Пересчитать день, игнорируя партиции и конверт в кэше; свежий ' +
            'результат перезапишет кэш. Рычаг повтора после status error.',
        type: Boolean,
        default: false,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    forceRefresh?: boolean;

    @ApiPropertyOptional({
        description:
            'Запрос сделан автообновлением, а не человеком: задача идёт ' +
            'фоном, с паузами после тяжёлых ответов Битрикса. Без флага ' +
            '(false) результат ждёт человек — пауз нет, пока лимит времени ' +
            'Битрикса далёк от предела. На ключ кэша и дедупликацию задач ' +
            'не влияет.',
        type: Boolean,
        default: false,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    autoRefresh?: boolean;

    @ApiPropertyOptional({
        description:
            'Дайджест по частям: клиент умеет показывать промежуточный ответ. ' +
            'Тогда после основы (записи и план дня, звонки) и после задач ' +
            'приходит status partial — WS-событием ' +
            'kpi-report:digest:partial и на повторный POST, — а итог, как ' +
            'раньше, kpi-report:digest:done или status ready. Что ещё ' +
            'считается — data.sections. Без флага (false) — только итог, ' +
            'пока он не готов, ответ queued. На ключ кэша и дедупликацию ' +
            'задач не влияет.',
        type: Boolean,
        default: false,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    progressive?: boolean;

    @ApiPropertyOptional({
        description:
            'Когда считать презентации и продажи дня (самая дорогая часть ' +
            'для Битрикса). now — сразу, как раньше. onDemand — только если ' +
            'они уже готовы в кэше (фоновое обновление, прошлое открытие); ' +
            'иначе не считаются: data.presentations — null, ' +
            'data.sections.presentations — deferred (и в итоге). Открывая ' +
            'вкладку «Презентации» или «Продажи», фронт шлёт тот же запрос с ' +
            'now: основа и задачи берутся из кэша частей, считаются только ' +
            'презентации; итог без них запросу с now готовым не отдаётся, а ' +
            'запросу onDemand — если презентации дня собраны позже него. ' +
            '«Пересчитать» (forceRefresh) считает их при любом значении. На ' +
            'ключ кэша и дедупликацию задач не влияет: запрос с now, ' +
            'пришедший, пока ждёт или идёт задача onDemand той же выборки, ' +
            'схлопывается в неё, и WS-событие done может принести итог с ' +
            'deferred — тогда повторить запрос с now.',
        type: String,
        enum: KPI_DIGEST_PRESENTATIONS_MODES,
        default: KPI_DIGEST_PRESENTATIONS_MODE.now,
        example: KPI_DIGEST_PRESENTATIONS_MODE.onDemand,
    })
    @IsOptional()
    @IsString()
    @IsIn(KPI_DIGEST_PRESENTATIONS_MODES)
    presentations?: KpiDigestPresentationsMode;
}

/** Сброс кэша дайджеста по домену (все дни или один день). */
export class KpiDigestCacheResetRequestDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, чей кэш нужно сбросить.',
        type: String,
        example: 'example.bitrix24.ru',
    })
    @IsString()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Сбросить только партиции этого дня (YYYY-MM-DD); без даты — ' +
            'весь кэш дайджеста домена.',
        type: String,
        example: '2026-10-14',
    })
    @IsOptional()
    @IsString()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, {
        message: 'date: ожидается YYYY-MM-DD',
    })
    date?: string;
}

export class KpiDigestCacheResetResponseDto {
    @ApiProperty({ description: 'Удалено строк в БД app_cache.', example: 3 })
    deletedDb: number;

    @ApiProperty({ description: 'Удалено ключей в Redis.', example: 3 })
    deletedRedis: number;
}
