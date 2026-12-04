import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/** Фильтр списка «Отчёты с ошибкой». */
export class EventReportJournalListQueryDto {
    @ApiPropertyOptional({
        description:
            'Домен портала. Не передан — упавшие отчёты всех порталов за 3 дня.',
        example: 'garantservisvoronezh.bitrix24.ru',
        type: String,
        maxLength: 255,
    })
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    domain?: string;
}

/** Отчёт в журнале: портал и номер операции. */
export class EventReportJournalRefDto {
    @ApiProperty({
        description: 'Домен портала, на котором отправлен отчёт.',
        example: 'garantservisvoronezh.bitrix24.ru',
        type: String,
        maxLength: 255,
    })
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    domain: string;

    @ApiProperty({
        description:
            'Номер операции отчёта (operationId) — из строки списка «Отчёты с ошибкой».',
        example: '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d',
        type: String,
        maxLength: 100,
    })
    @IsString()
    @IsNotEmpty()
    @MaxLength(100)
    operationId: string;
}
