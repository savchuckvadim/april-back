import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

/**
 * Версии разбора — вынесены из общего файла контракта агента (лимит файла);
 * имена и декораторы прежние, реэкспорт через барель.
 */

/**
 * Версии разбора (план AI-аналитики ОП, §5.4): по ним витрина решает,
 * какие разборы сравнимы между собой (comparableFrom). Внутренний конвейер
 * заполняет их сам (call-report-versions.const.ts), внешний агент может
 * прислать свои.
 */
export class AgentAnalysisVersionsDto {
    @ApiProperty({
        description: 'Версия промпта разбора (фокус-вызовы + синтез).',
        example: 'focus-v2.1-2026-09-05',
        type: String,
    })
    @IsString()
    prompt: string;

    @ApiProperty({
        description: 'Версия рубрики: состав разделов и шкала оценок.',
        example: 'sections-7-v1',
        type: String,
    })
    @IsString()
    rubric: string;

    @ApiProperty({
        description:
            'Хэш реестра типов звонков домена (короткий sha1 отсортированных ' +
            'кодов) либо builtin, если реестр был недоступен.',
        example: '3f2a9c1b0d7e',
        type: String,
    })
    @IsString()
    registry: string;

    @ApiProperty({
        description: 'Дата правила атрибуции менеджера звонка (YYYY-MM-DD).',
        example: '2026-08-24',
        type: String,
    })
    @IsString()
    attribution: string;

    @ApiProperty({
        description: 'Дата версии классификатора типов звонков (YYYY-MM-DD).',
        example: '2026-09-05',
        type: String,
    })
    @IsString()
    classifier: string;

    @ApiPropertyOptional({
        description:
            'Метка методики портала «код@версия», если разбор шёл с ' +
            'методикой; нет — разбор одним ядром.',
        example: 'polyansky@1.0.0',
        type: String,
    })
    @IsOptional()
    @IsString()
    methodology?: string;

    @ApiPropertyOptional({
        description:
            'Метка правил разбора портала «имя@версия» через запятую, если ' +
            'разбор шёл с правилами портала (настройка analysisRules); нет — ' +
            'разбор без правил. Даты не несёт и ряд оценок не рвёт.',
        example: 'cold-demo@1',
        type: String,
    })
    @IsOptional()
    @IsString()
    rules?: string;
}
