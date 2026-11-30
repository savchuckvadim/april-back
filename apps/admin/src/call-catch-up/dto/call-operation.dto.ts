import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';
import {
    CALL_OPERATION_ID_PATTERN,
    CALL_OPERATION_KINDS,
    CALL_OPERATION_STATUSES,
    type CallOperationKind,
    type CallOperationStatus,
} from '@lib/call-lib/call-report/call-catch-up';

/** Опрос состояния операции над звонками — общий для догона и повторного распознавания. */
export class CallOperationQueryDto {
    @ApiProperty({
        description: 'Номер операции из ответа на запуск.',
        example: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
        type: String,
        pattern: CALL_OPERATION_ID_PATTERN.source,
    })
    @IsString()
    @Matches(CALL_OPERATION_ID_PATTERN, {
        message: 'Номер операции задан неверно.',
    })
    operationId: string;
}

/** Общие поля состояния операции; итог добавляет наследник со своим типом. */
export abstract class CallOperationStateBaseDto {
    @ApiProperty({
        description: 'Номер операции — по нему читается состояние.',
        example: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
        type: String,
    })
    operationId: string;

    @ApiProperty({
        description:
            'Вид операции: догон за период или повторное распознавание.',
        enum: CALL_OPERATION_KINDS,
        example: 'catch_up',
    })
    kind: CallOperationKind;

    @ApiProperty({
        description:
            'Состояние: в очереди, идёт, готово или не выполнено (причина в error).',
        enum: CALL_OPERATION_STATUSES,
        example: 'done',
    })
    status: CallOperationStatus;

    @ApiProperty({
        description: 'Домен портала.',
        example: 'gsr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Причина отказа словами; null — ошибки нет.',
        example:
            'Разбор звонков на портале выключен: включите «Обрабатывать звонки портала» в настройках AI портала и повторите догон.',
        type: String,
        nullable: true,
    })
    error: string | null;

    @ApiProperty({
        description: 'Момент последнего изменения состояния, ISO.',
        example: '2026-11-29T11:05:12.000Z',
        type: String,
    })
    updatedAt: string;
}
