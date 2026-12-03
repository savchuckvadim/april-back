/**
 * DTO ручек переразбора по списку транскрипций:
 * `POST admin/ai-analytics/reanalyze-calls` (запуск) и
 * `GET admin/ai-analytics/reanalyze-calls-status` (статус по ключу списка).
 * Статус прогона — та же запись, что у переразбора периода, плюс ключ и
 * номера списка.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    ArrayUnique,
    IsArray,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
    Max,
    Min,
} from 'class-validator';
import { IsBooleanFlag } from '@lib/core/decorators/dto/boolean-flag.decorator';
import { CALL_TRANSCRIPTION_ID_PATTERN } from '@lib/call-lib/call-report/call-catch-up/call-retranscribe.types';
import {
    REANALYSIS_LIST_LIMITS,
    REANALYSIS_LIST_STATUS_KEY_PATTERN,
} from '../../contracts/reanalysis-list.types';
import type {
    ReanalyzeListRunResult,
    ReanalyzeListStatusResult,
} from '../services/ai-analytics-reanalyze-list.service';
import {
    normalizeTranscriptionIds,
    trimLower,
} from './ai-analytics-dto.transforms';
import { AiAnalyticsReanalysisRunStatusDto } from './ai-analytics-reanalyze-status.dto';

const DOMAIN_EXAMPLE = 'garantservisvoronezh.bitrix24.ru';
const RUN_KEY_EXAMPLE = 'list:3f9a1c0b7d2e';

/** Домен портала — общее у запуска и статуса. */
class AiAnalyticsReanalyzeListDomainDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, чьи звонки переразбирать.',
        example: DOMAIN_EXAMPLE,
        type: String,
    })
    @Transform(trimLower)
    @IsString()
    @IsNotEmpty({ message: 'domain обязателен' })
    domain: string;
}

/** Запуск переразбора по списку транскрипций. */
export class AiAnalyticsReanalyzeListRunDto extends AiAnalyticsReanalyzeListDomainDto {
    @ApiProperty({
        description:
            `Номера транскрипций портала, от ${REANALYSIS_LIST_LIMITS.min} до ` +
            `${REANALYSIS_LIST_LIMITS.max}, без повторов (ведущие нули ` +
            'отбрасываются: 071869 и 71869 — повтор). Переразбираются все, ' +
            'у кого есть готовая расшифровка и активный разбор, — даже если ' +
            'разбор уже текущей версии промпта; остальные пропускаются с ' +
            'причиной в статусе.',
        example: ['71869', '71902'],
        type: [String],
        minItems: REANALYSIS_LIST_LIMITS.min,
        maxItems: REANALYSIS_LIST_LIMITS.max,
    })
    @Type(() => String)
    @Transform(normalizeTranscriptionIds)
    @IsArray()
    @ArrayMinSize(REANALYSIS_LIST_LIMITS.min, {
        message: 'transcriptionIds: нужен хотя бы один номер',
    })
    @ArrayMaxSize(REANALYSIS_LIST_LIMITS.max, {
        message: `transcriptionIds: не больше ${REANALYSIS_LIST_LIMITS.max} номеров`,
    })
    @ArrayUnique({ message: 'transcriptionIds: номера не должны повторяться' })
    @IsString({ each: true })
    @Matches(CALL_TRANSCRIPTION_ID_PATTERN, {
        each: true,
        message: 'transcriptionIds: номер транскрипции — целое число',
    })
    transcriptionIds: string[];

    @ApiPropertyOptional({
        description:
            `Квота звонков на одну часть прогона (1..${REANALYSIS_LIST_LIMITS.max}); ` +
            'не задана — значение по умолчанию (весь список одной частью). ' +
            'Остаток джоба дорабатывает продолжениями сама.',
        example: 5,
        type: Number,
        minimum: 1,
        maximum: REANALYSIS_LIST_LIMITS.max,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(REANALYSIS_LIST_LIMITS.max)
    quota?: number;

    @ApiPropertyOptional({
        description:
            'Без вызовов модели: только кандидаты с пропусками по причинам и ' +
            'оценка стоимости в запись статуса.',
        example: true,
        type: Boolean,
    })
    @IsOptional()
    @IsBooleanFlag()
    dryRun?: boolean;
}

/** Ответ запуска переразбора по списку. */
export class AiAnalyticsReanalyzeListRunResultDto
    implements ReanalyzeListRunResult
{
    @ApiProperty({
        description: 'Домен портала.',
        example: DOMAIN_EXAMPLE,
        type: String,
    })
    domain: string;

    @ApiProperty({
        description:
            'Ключ статуса прогона по списку — по нему читается статус ' +
            '(reanalyze-calls-status). Тот же список в другом порядке даёт ' +
            'тот же ключ; у dryRun ключ с окончанием :dry — его статус ' +
            'отдельный и боевой не затирает.',
        example: RUN_KEY_EXAMPLE,
        type: String,
    })
    runKey: string;

    @ApiProperty({
        description:
            'Номера транскрипций прогона без ведущих нулей, в порядке запроса.',
        example: ['71869', '71902'],
        type: [String],
    })
    transcriptionIds: string[];

    @ApiProperty({
        description: 'Запущена оценка без модели (dryRun) или боевой прогон.',
        example: false,
        type: Boolean,
    })
    dryRun: boolean;

    @ApiProperty({
        description:
            'Поставлена ли джоба CALL_REPORT_REANALYZE в очередь CALL_REPORT.',
        example: true,
        type: Boolean,
    })
    dispatched: boolean;

    @ApiProperty({
        description:
            'Идентификатор джобы первой части (домен, ключ списка, режим); ' +
            'null — не поставлена.',
        example: `call-report-reanalyze:${DOMAIN_EXAMPLE}:${RUN_KEY_EXAMPLE}:run:part-1`,
        type: String,
        nullable: true,
    })
    jobId: string | null;

    @ApiProperty({
        description:
            'Почему не запущено: очередь недоступна или список негоден; ' +
            'null — запущено.',
        example: null,
        type: String,
        nullable: true,
    })
    reason: string | null;

    @ApiProperty({
        description: 'Квота звонков на часть, с которой уйдёт прогон.',
        example: 300,
        type: Number,
    })
    quota: number;
}

/** Запрос статуса прогона по списку. */
export class AiAnalyticsReanalyzeListStatusQueryDto extends AiAnalyticsReanalyzeListDomainDto {
    @ApiProperty({
        description:
            'Ключ статуса из ответа запуска (runKey): list: и 12 знаков hex, ' +
            'у dryRun — с окончанием :dry.',
        example: RUN_KEY_EXAMPLE,
        type: String,
    })
    @IsString()
    @Matches(REANALYSIS_LIST_STATUS_KEY_PATTERN, {
        message: 'runKey: ожидается list: и 12 знаков hex (у dryRun — с :dry)',
    })
    runKey: string;
}

/** Статус прогона по списку: статус прогона плюс ключ и номера списка. */
export class AiAnalyticsReanalysisListRunStatusDto extends AiAnalyticsReanalysisRunStatusDto {
    @ApiProperty({
        description: 'Ключ статуса прогона по списку (у dryRun — с :dry).',
        example: RUN_KEY_EXAMPLE,
        type: String,
        required: false,
    })
    runKey?: string;

    @ApiProperty({
        description:
            'Номера транскрипций прогона. Период (from/to) у прогона по ' +
            'списку — пустые строки, сотрудники (userIds) — null.',
        example: ['71869', '71902'],
        type: [String],
        required: false,
    })
    transcriptionIds?: string[];
}

/** Ответ ручки статуса прогона по списку. */
export class AiAnalyticsReanalyzeListStatusDto
    implements ReanalyzeListStatusResult
{
    @ApiProperty({
        description: 'Домен портала.',
        example: DOMAIN_EXAMPLE,
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Ключ прогона по списку.',
        example: RUN_KEY_EXAMPLE,
        type: String,
    })
    runKey: string;

    @ApiProperty({
        description:
            'Статус прогона: кандидаты, сделано, сбои, пропуски по причинам, ' +
            'токены и цена, finished; null — прогона с таким ключом не было.',
        type: AiAnalyticsReanalysisListRunStatusDto,
        nullable: true,
    })
    run: AiAnalyticsReanalysisListRunStatusDto | null;

    @ApiProperty({
        description: 'Идентификатор записи ais статуса; null — записи нет.',
        example: '994180',
        type: String,
        nullable: true,
    })
    runRecordId: string | null;

    @ApiProperty({
        description:
            'Подключён ли запуск (очередь CALL_REPORT доступна сборке).',
        example: true,
        type: Boolean,
    })
    runAvailable: boolean;

    @ApiProperty({
        description: 'Порядок действий владельца вокруг прогона.',
        example: 'Порядок: dryRun → запуск → ждать finished: true.',
        type: String,
    })
    hint: string;
}
