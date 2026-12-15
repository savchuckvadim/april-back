import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsPositive,
    IsString,
} from 'class-validator';

/**
 * День планов: годы 2000–2100 (2000-01-01 — «начало времён» перенесённых
 * норм; дальше 2100 — опечатка), месяц 01–12, число 01–31; существование
 * даты (30 февраля) проверяет IsISO8601 strict.
 */
export const PLAN_DAY_PATTERN =
    /^(20\d\d|2100)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Месяц календаря планов: YYYY-MM, годы 2000–2100. */
export const PLAN_MONTH_PATTERN = /^(20\d\d|2100)-(0[1-9]|1[0-2])$/;

export const PLAN_DAY_MESSAGE = 'ожидается день YYYY-MM-DD в 2000–2100 годах';

export const trimValue = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value;

const trimLower = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Портал запроса. */
export class PlanDomainRequestDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, чьи планы читаются или правятся.',
        type: String,
        example: 'alfacentr.bitrix24.ru',
    })
    @Transform(trimLower)
    @IsString()
    @IsNotEmpty()
    domain: string;
}

/** Портал и автор правки (аудит created_by / updated_by). */
export class PlanEditorRequestDto extends PlanDomainRequestDto {
    @ApiPropertyOptional({
        description:
            'Bitrix ID сотрудника, который правит (руководитель во фрейме). ' +
            'Пишется в created_by / updated_by для аудита; не передан — ' +
            'автор не записывается.',
        type: Number,
        example: 1,
    })
    @IsOptional()
    @IsInt()
    @IsPositive()
    editorUserId?: number;
}
