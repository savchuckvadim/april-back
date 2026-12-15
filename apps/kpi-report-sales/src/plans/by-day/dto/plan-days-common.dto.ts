import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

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

/** requesterUserId: Bitrix ID цифрами, как сверяет guard сессии портала. */
export const REQUESTER_USER_ID_PATTERN = /^\d{1,32}$/;

/** Портал запроса и (по желанию) пользователь — для чтений. */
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

    @ApiPropertyOptional({
        description:
            'Bitrix ID пользователя, открывшего отчёт; передан — guard ' +
            'сессии портала сверяет его с сессией.',
        type: String,
        example: '447',
    })
    @IsOptional()
    @IsString()
    @Matches(REQUESTER_USER_ID_PATTERN, {
        message: 'requesterUserId: ожидается Bitrix ID цифрами',
    })
    requesterUserId?: string;
}

/** Портал и автор правки — пользователь сессии (аудит created_by / updated_by). */
export class PlanEditorRequestDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, чьи планы правятся.',
        type: String,
        example: 'alfacentr.bitrix24.ru',
    })
    @Transform(trimLower)
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description:
            'Bitrix ID пользователя, который правит: guard сессии портала ' +
            'сверяет его с сессией («Смотреть как…» на правках закрыт). ' +
            'Право — руководитель ОП или ЦУП и суперпользователь; пишется в ' +
            'created_by / updated_by.',
        type: String,
        example: '447',
    })
    @IsString()
    @Matches(REQUESTER_USER_ID_PATTERN, {
        message: 'requesterUserId: ожидается Bitrix ID цифрами',
    })
    requesterUserId: string;
}
