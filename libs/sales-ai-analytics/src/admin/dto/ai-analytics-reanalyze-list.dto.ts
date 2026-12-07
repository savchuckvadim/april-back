/**
 * DTO ручки запуска переразбора по списку транскрипций
 * `POST admin/ai-analytics/reanalyze-calls`. Статус по ключу списка
 * (`GET admin/ai-analytics/reanalyze-calls-status`) —
 * `ai-analytics-reanalyze-list-status.dto.ts`, тип звонка для номера —
 * `ai-analytics-reanalyze-call-type.dto.ts`.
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
    ValidateNested,
} from 'class-validator';
import { IsBooleanFlag } from '@lib/core/decorators/dto/boolean-flag.decorator';
import { CALL_TRANSCRIPTION_ID_PATTERN } from '@lib/call-lib/call-report/call-catch-up/call-retranscribe.types';
import { REANALYSIS_LIST_LIMITS } from '../../contracts/reanalysis-list.types';
import type { ReanalyzeListRunResult } from '../services/ai-analytics-reanalyze-list.service';
import {
    normalizeTranscriptionIds,
    trimLower,
} from './ai-analytics-dto.transforms';
import {
    AiAnalyticsReanalyzeCallTypeDto,
    callTypeItemKey,
    IsCallTypesInList,
} from './ai-analytics-reanalyze-call-type.dto';

/** Примеры Swagger — общие с DTO статуса. */
export const REANALYZE_LIST_EXAMPLES = {
    domain: 'garantservisvoronezh.bitrix24.ru',
    runKey: 'list:3f9a1c0b7d2e',
    transcriptionIds: ['71869', '71902'],
    callTypes: [{ transcriptionId: '71869', callType: 'cold' }],
} as const;

/** Домен портала — общее у запуска и статуса. */
export class AiAnalyticsReanalyzeListDomainDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, чьи звонки переразбирать.',
        example: REANALYZE_LIST_EXAMPLES.domain,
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
        example: REANALYZE_LIST_EXAMPLES.transcriptionIds,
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

    @ApiPropertyOptional({
        description:
            'Тип звонка, заданный вручную для отдельных номеров списка (когда ' +
            'классификатор ошибся): звонок переразбирается по заданию и ' +
            'методике этого типа — даже если уже переразобран этим прогоном ' +
            'с другим типом, — тип сохраняется в разборе и действует при ' +
            'следующих переразборах. Номер — только из transcriptionIds, ' +
            `каждый не больше одного раза, всего до ${REANALYSIS_LIST_LIMITS.max}. ` +
            'Ключ прогона от поля не зависит. Не задано — тип берётся из ' +
            'прежнего разбора.',
        example: REANALYZE_LIST_EXAMPLES.callTypes,
        type: [AiAnalyticsReanalyzeCallTypeDto],
        maxItems: REANALYSIS_LIST_LIMITS.max,
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(REANALYSIS_LIST_LIMITS.max, {
        message: `callTypes: не больше ${REANALYSIS_LIST_LIMITS.max} элементов`,
    })
    @ValidateNested({ each: true })
    @Type(() => AiAnalyticsReanalyzeCallTypeDto)
    @ArrayUnique(callTypeItemKey, {
        message: 'callTypes: номер транскрипции задан дважды',
    })
    @IsCallTypesInList({
        message: 'callTypes: номер транскрипции не из списка transcriptionIds',
    })
    callTypes?: AiAnalyticsReanalyzeCallTypeDto[];
}

/** Ответ запуска переразбора по списку. */
export class AiAnalyticsReanalyzeListRunResultDto
    implements ReanalyzeListRunResult
{
    @ApiProperty({
        description: 'Домен портала.',
        example: REANALYZE_LIST_EXAMPLES.domain,
        type: String,
    })
    domain: string;

    @ApiProperty({
        description:
            'Ключ статуса прогона по списку — по нему читается статус ' +
            '(reanalyze-calls-status). Тот же список в другом порядке даёт ' +
            'тот же ключ; у dryRun ключ с окончанием :dry — его статус ' +
            'отдельный и боевой не затирает.',
        example: REANALYZE_LIST_EXAMPLES.runKey,
        type: String,
    })
    runKey: string;

    @ApiProperty({
        description:
            'Номера транскрипций прогона без ведущих нулей, в порядке запроса.',
        example: REANALYZE_LIST_EXAMPLES.transcriptionIds,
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
        example: `call-report-reanalyze:${REANALYZE_LIST_EXAMPLES.domain}:${REANALYZE_LIST_EXAMPLES.runKey}:run:part-1`,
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

    @ApiProperty({
        description:
            'Типы звонков, заданные вручную и принятые к работе (номера без ' +
            'ведущих нулей); не задавались — пустой массив.',
        example: REANALYZE_LIST_EXAMPLES.callTypes,
        type: [AiAnalyticsReanalyzeCallTypeDto],
    })
    callTypes: AiAnalyticsReanalyzeCallTypeDto[];
}
