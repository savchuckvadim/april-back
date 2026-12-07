/**
 * Тип звонка, заданный вручную для номера списка переразбора
 * (`POST admin/ai-analytics/reanalyze-calls`, поле `callTypes`): элемент
 * запроса, ответа и статуса и проверка «номер есть в списке».
 */
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    IsIn,
    IsString,
    Matches,
    ValidateBy,
    type ValidationArguments,
    type ValidationOptions,
} from 'class-validator';
import { CALL_TRANSCRIPTION_ID_PATTERN } from '@lib/call-lib/call-report/call-catch-up/call-retranscribe.types';
import {
    REANALYSIS_MANUAL_CALL_TYPE_CODES,
    REANALYSIS_NOT_MANUAL_CALL_TYPES,
    type ReanalysisListCallType,
    type ReanalysisManualCallType,
} from '../../contracts/reanalysis-call-type.types';
import { normalizeTranscriptionIdValue } from './ai-analytics-dto.transforms';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Тип звонка для одного номера списка. */
export class AiAnalyticsReanalyzeCallTypeDto implements ReanalysisListCallType {
    @ApiProperty({
        description:
            'Номер транскрипции из transcriptionIds, которому задаётся тип ' +
            '(ведущие нули отбрасываются: 05369 и 5369 — один номер).',
        example: '5369',
        type: String,
    })
    @Transform(normalizeTranscriptionIdValue)
    @IsString()
    @Matches(CALL_TRANSCRIPTION_ID_PATTERN, {
        message: 'callTypes: номер транскрипции — целое число',
    })
    transcriptionId: string;

    @ApiProperty({
        description:
            'Тип звонка, по заданию и методике которого звонок ' +
            'переразбирается; сохраняется в разборе (manualCallType) и ' +
            'действует при следующих переразборах. Код ' +
            `${REANALYSIS_NOT_MANUAL_CALL_TYPES.join(', ')} задать нельзя: ` +
            'нерелевантный звонок не разбирается.',
        enum: REANALYSIS_MANUAL_CALL_TYPE_CODES,
        example: 'cold',
        type: String,
    })
    @IsString()
    @IsIn(REANALYSIS_MANUAL_CALL_TYPE_CODES, {
        message:
            'callTypes: тип звонка — один из кодов ' +
            `${REANALYSIS_MANUAL_CALL_TYPE_CODES.join(', ')} ` +
            '(нерелевантный звонок не переразбирается)',
    })
    callType: ReanalysisManualCallType;
}

/** Ключ элемента для проверки повторов: номер транскрипции. */
export const callTypeItemKey = (item: unknown): unknown =>
    isRecord(item) ? item.transcriptionId : item;

/**
 * Каждый номер из `callTypes` есть в `transcriptionIds` того же запроса
 * (оба уже без ведущих нулей). Не массивы — пропуск: их отсекают свои
 * валидаторы полей.
 */
export function IsCallTypesInList(
    options?: ValidationOptions,
): PropertyDecorator {
    return ValidateBy(
        {
            name: 'isCallTypesInList',
            validator: {
                validate: (value: unknown, args?: ValidationArguments) => {
                    const ids = isRecord(args?.object)
                        ? args.object.transcriptionIds
                        : undefined;
                    if (!Array.isArray(value) || !Array.isArray(ids)) {
                        return true;
                    }
                    return value.every(
                        item =>
                            !isRecord(item) ||
                            ids.includes(item.transcriptionId),
                    );
                },
            },
        },
        options,
    );
}
