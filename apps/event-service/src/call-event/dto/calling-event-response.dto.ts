import { ApiProperty } from '@nestjs/swagger';

/** Ответ на отчёт о звонке; форма та же, что у старого бэка (`EResult`). */
export class CallingEventResponseDto {
    @ApiProperty({
        description: 'Принят ли отчёт: 0 — принят и стоит в очереди.',
        example: 0,
        type: Number,
    })
    resultCode: number;
}
