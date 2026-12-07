import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    ArrayUnique,
    IsArray,
    IsBoolean,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
    MaxLength,
} from 'class-validator';
import {
    CALL_RETRANSCRIBE_IDS,
    CALL_TRANSCRIPTION_ID_PATTERN,
    type CallRetranscribeResult,
    type CallRetranscribeSkip,
    type CallRetranscribeState,
} from '@lib/call-lib/call-report/call-catch-up';
import { CallOperationStateBaseDto } from './call-operation.dto';

/** Запуск повторного распознавания звонков одного портала. */
export class CallRetranscribeStartDto {
    @ApiProperty({
        description: 'Домен портала, чьи расшифровки перераспознаются.',
        example: 'gsr.bitrix24.ru',
        type: String,
        maxLength: 255,
    })
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    domain: string;

    @ApiProperty({
        description:
            'Номера расшифровок этого портала (видны в списке «Статистика ' +
            'AI»), от 1 до 50. Запись каждого звонка скачивается и ' +
            'распознаётся заново; после удачи старые классификация и разбор ' +
            'замещаются новыми, карточка в Битриксе обновляется.',
        example: ['4461', '4500'],
        type: [String],
        minItems: CALL_RETRANSCRIBE_IDS.min,
        maxItems: CALL_RETRANSCRIBE_IDS.max,
    })
    @IsArray()
    @ArrayMinSize(CALL_RETRANSCRIBE_IDS.min)
    @ArrayMaxSize(CALL_RETRANSCRIBE_IDS.max)
    @ArrayUnique()
    @Type(() => String)
    @IsString({ each: true })
    @Matches(CALL_TRANSCRIPTION_ID_PATTERN, {
        each: true,
        message: 'Номер расшифровки — целое число.',
    })
    transcriptionIds: string[];

    @ApiProperty({
        description:
            'Только расшифровка: разбор и карточка в Битриксе не трогаются, ' +
            'новый разбор не запускается; разбор обновляется переразбором по ' +
            'списку (admin/ai-analytics/reanalyze-calls). Нет или false — ' +
            'как раньше: после удачи новый разбор и обновление карточки.',
        example: true,
        type: Boolean,
        required: false,
        default: false,
    })
    @IsOptional()
    @IsBoolean()
    textOnly?: boolean;
}

/** Строка, которую не удалось поставить на повторное распознавание. */
export class CallRetranscribeSkipDto implements CallRetranscribeSkip {
    @ApiProperty({
        description: 'Номер расшифровки.',
        example: '4461',
        type: String,
    })
    transcriptionId: string;

    @ApiProperty({
        description: 'Почему не поставлена, словами.',
        example:
            'Звонок сейчас в обработке — дождитесь её окончания и повторите.',
        type: String,
    })
    reason: string;
}

/** Итог повторного распознавания: сколько строк поставлено в очередь. */
export class CallRetranscribeResultDto implements CallRetranscribeResult {
    @ApiProperty({
        description: 'Сколько строк просили перераспознать.',
        example: 2,
        type: Number,
    })
    requested: number;

    @ApiProperty({
        description:
            'Сколько строк поставлено в очередь на распознавание. Само ' +
            'распознавание идёт потом, обычным путём очереди звонков.',
        example: 2,
        type: Number,
    })
    queued: number;

    @ApiProperty({
        description: 'Строки, которые не поставлены, с причиной.',
        type: [CallRetranscribeSkipDto],
    })
    skipped: CallRetranscribeSkipDto[];
}

/** Состояние повторного распознавания — ответ на запуск и на опрос. */
export class CallRetranscribeStateDto
    extends CallOperationStateBaseDto
    implements CallRetranscribeState
{
    @ApiProperty({
        description: 'Итог; null — ещё не готово или отказ.',
        type: CallRetranscribeResultDto,
        nullable: true,
    })
    result: CallRetranscribeResultDto | null;
}
