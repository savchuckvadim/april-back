import { ApiProperty } from '@nestjs/swagger';

/** Итог ручки «записать зеркало сейчас». */
export class PlanMirrorRunResponseDto {
    @ApiProperty({
        description:
            'Задача зеркала планов в поля пользователя поставлена в очередь ' +
            '(или такая уже ждёт). false — очередь недоступна, зеркало ' +
            'повторится ночью.',
        type: Boolean,
        example: true,
    })
    queued: boolean;
}
