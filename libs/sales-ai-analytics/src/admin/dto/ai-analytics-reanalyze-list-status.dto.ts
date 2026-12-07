/**
 * DTO ручки статуса переразбора по списку транскрипций
 * `GET admin/ai-analytics/reanalyze-calls-status` (вынесено из
 * `ai-analytics-reanalyze-list.dto.ts` по лимиту файла). Статус прогона —
 * та же запись, что у переразбора периода, плюс ключ, номера списка и
 * заданные вручную типы звонков.
 */
import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import { REANALYSIS_LIST_STATUS_KEY_PATTERN } from '../../contracts/reanalysis-list.types';
import type { ReanalyzeListStatusResult } from '../services/ai-analytics-reanalyze-list.service';
import { AiAnalyticsReanalyzeCallTypeDto } from './ai-analytics-reanalyze-call-type.dto';
import {
    AiAnalyticsReanalyzeListDomainDto,
    REANALYZE_LIST_EXAMPLES,
} from './ai-analytics-reanalyze-list.dto';
import { AiAnalyticsReanalysisRunStatusDto } from './ai-analytics-reanalyze-status.dto';

/** Запрос статуса прогона по списку. */
export class AiAnalyticsReanalyzeListStatusQueryDto extends AiAnalyticsReanalyzeListDomainDto {
    @ApiProperty({
        description:
            'Ключ статуса из ответа запуска (runKey): list: и 12 знаков hex, ' +
            'у dryRun — с окончанием :dry.',
        example: REANALYZE_LIST_EXAMPLES.runKey,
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
        example: REANALYZE_LIST_EXAMPLES.runKey,
        type: String,
        required: false,
    })
    runKey?: string;

    @ApiProperty({
        description:
            'Номера транскрипций прогона. Период (from/to) у прогона по ' +
            'списку — пустые строки, сотрудники (userIds) — null.',
        example: REANALYZE_LIST_EXAMPLES.transcriptionIds,
        type: [String],
        required: false,
    })
    transcriptionIds?: string[];

    @ApiProperty({
        description:
            'Типы звонков, заданные вручную в последнем запуске прогона ' +
            '(номер транскрипции и код типа); не задавались — поля нет.',
        example: REANALYZE_LIST_EXAMPLES.callTypes,
        type: [AiAnalyticsReanalyzeCallTypeDto],
        required: false,
    })
    callTypes?: AiAnalyticsReanalyzeCallTypeDto[];
}

/** Ответ ручки статуса прогона по списку. */
export class AiAnalyticsReanalyzeListStatusDto
    implements ReanalyzeListStatusResult
{
    @ApiProperty({
        description: 'Домен портала.',
        example: REANALYZE_LIST_EXAMPLES.domain,
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Ключ прогона по списку.',
        example: REANALYZE_LIST_EXAMPLES.runKey,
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
