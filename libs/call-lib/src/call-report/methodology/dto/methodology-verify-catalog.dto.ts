import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CatalogEntry } from '../methodology-catalog.const';
import {
    METHODOLOGY_VERIFY_OPTIONS,
    type MethodologyVerifyOption,
} from '../methodology-verify.const';
import {
    CHECKPOINT_DISPUTE_REASONS,
    type CheckpointDisputeReason,
} from '../methodology-verify.types';

/**
 * Справочники проверки вердиктов для формы методики — вынесены из
 * methodology-catalog.dto.ts по лимиту файла.
 */

/** Поле проверки вердиктов для формы. */
export class CatalogVerifyOptionDto
    implements CatalogEntry<MethodologyVerifyOption>
{
    @ApiProperty({
        description:
            'Путь поля в конфиге: verify — проверки по расшифровке (задан ' +
            'объект), verify.quotes — ещё и проверка цитат моделью.',
        enum: METHODOLOGY_VERIFY_OPTIONS,
        example: 'verify.quotes',
    })
    code: MethodologyVerifyOption;

    @ApiProperty({
        description: 'Подпись галочки в форме.',
        example: 'Проверять цитаты моделью',
        type: String,
    })
    title: string;

    @ApiPropertyOptional({
        description: 'Пояснение: что проверяется, сколько стоит, что при сбое.',
        example: 'Один короткий запрос к модели на разбор, без расшифровки.',
        type: String,
    })
    hint?: string;
}

/** Причина «спорно» у пункта в разборе — для формы и подсказок. */
export class CatalogDisputeReasonDto
    implements CatalogEntry<CheckpointDisputeReason>
{
    @ApiProperty({
        description:
            'Код причины: quote_not_found — цитата не нашлась в расшифровке, ' +
            'wrong_speaker — слова другой стороны, quote_not_proving — модель ' +
            'сочла, что цитата пункт не доказывает, facts_conflict — вердикт ' +
            'спорит с фактами того же разбора.',
        enum: CHECKPOINT_DISPUTE_REASONS,
        example: 'wrong_speaker',
    })
    code: CheckpointDisputeReason;

    @ApiProperty({
        description: 'Причина словами, со строчной: «спорно: …».',
        example: 'в цитате слова другой стороны',
        type: String,
    })
    title: string;

    @ApiPropertyOptional({
        description: 'Пояснение причины для подсказки.',
        example:
            'Цитату сказала не та сторона: пункт о словах менеджера, а говорил клиент.',
        type: String,
    })
    hint?: string;
}
