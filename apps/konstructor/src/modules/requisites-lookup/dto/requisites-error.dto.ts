import { ApiProperty } from '@nestjs/swagger';
import {
    REQUISITES_ERROR_CODES,
    type RequisitesErrorCode,
} from '../lib/requisites-lookup.const';

/** Ошибка поиска реквизитов: ответ 400 с кодом для подсказки менеджеру. */
export class RequisitesErrorDto {
    @ApiProperty({
        description: 'Результат: 1 — ошибка.',
        type: Number,
        example: 1,
    })
    resultCode: number;

    @ApiProperty({
        description: 'Текст для менеджера по-русски.',
        type: String,
        example: 'ИНН не прошёл проверку контрольной суммы, проверьте цифры',
    })
    message: string;

    @ApiProperty({
        description:
            'Код причины: неверный ввод, поиск выключен, сервис не настроен, ' +
            'лимит запросов, сервис недоступен.',
        enum: Object.values(REQUISITES_ERROR_CODES),
        type: String,
        example: REQUISITES_ERROR_CODES.invalidInput,
    })
    code: RequisitesErrorCode;
}
