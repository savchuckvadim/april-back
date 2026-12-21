import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

/**
 * День планов: годы 2000–2100 (`PLAN_DATE_YEARS`; 2000-01-01 — «начало
 * времён» перенесённых норм; дальше 2100 — опечатка), месяц 01–12, число
 * 01–31; существование даты (30 февраля) проверяет IsISO8601 strict.
 * Тексты отказа — `PLAN_VALIDATION_MESSAGES`.
 */
export const PLAN_DAY_PATTERN =
    /^(20\d\d|2100)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Месяц календаря планов: YYYY-MM, годы 2000–2100 (`PLAN_DATE_YEARS`). */
export const PLAN_MONTH_PATTERN = /^(20\d\d|2100)-(0[1-9]|1[0-2])$/;

export const trimValue = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value;

/** Массив без повторов (порядок первого появления); не массив — как есть. */
export const uniqueItems = ({ value }: { value: unknown }): unknown =>
    Array.isArray(value) ? [...new Set<unknown>(value)] : value;

/** Домен портала: без пробелов по краям и в нижнем регистре. */
export const trimLower = ({ value }: { value: unknown }): unknown =>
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

/**
 * Портал и пользователь сессии с правом настраивать планы: правки (автор —
 * created_by / updated_by) и чтения с причинами отсутствий (нормы,
 * календарь месяца).
 */
export class PlanEditorRequestDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, чьи планы читаются или правятся.',
        type: String,
        example: 'alfacentr.bitrix24.ru',
    })
    @Transform(trimLower)
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description:
            'Bitrix ID пользователя сессии: guard сессии портала сверяет его ' +
            'с ключом всегда (ручка без ключа — 401), на правках «Смотреть ' +
            'как…» закрыт. Право — суперпользователь April или руководитель ' +
            'ОП / ЦУП (headOf op или cup структуры отделов продаж — как ' +
            'фронтовое PLANS_CONFIGURE); у правок пишется в created_by / ' +
            'updated_by.',
        type: String,
        example: '447',
    })
    @IsString()
    @Matches(REQUESTER_USER_ID_PATTERN, {
        message: 'requesterUserId: ожидается Bitrix ID цифрами',
    })
    requesterUserId: string;
}
