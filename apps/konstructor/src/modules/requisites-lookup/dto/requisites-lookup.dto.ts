import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const DOMAIN_DESCRIPTION = 'Домен портала Битрикс; должен совпадать с сессией.';

/**
 * Поиск организации или ИП по ИНН или ОГРН. Пустые значения, формат и
 * контрольные суммы проверяет use-case: менеджер получает русский текст с
 * кодом `REQUISITES_INVALID_INPUT`, а не английский ответ class-validator.
 */
export class RequisitesLookupDto {
    @ApiProperty({
        description: DOMAIN_DESCRIPTION,
        type: String,
        example: 'april-garant.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'ИНН организации (10 цифр) или ИП (12 цифр). Нужен ИНН или ОГРН.',
        type: String,
        nullable: true,
        example: '7719402047',
    })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    inn?: string;

    @ApiPropertyOptional({
        description:
            'ОГРН (13 цифр) или ОГРНИП (15 цифр). Нужен ИНН или ОГРН; ' +
            'если заданы оба, ищется по ИНН.',
        type: String,
        nullable: true,
        example: '1157746123456',
    })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    ogrn?: string;

    @ApiPropertyOptional({
        description:
            'КПП (9 знаков): выбрать конкретный филиал. Работает вместе с ИНН.',
        type: String,
        nullable: true,
        example: '771901001',
    })
    @IsOptional()
    @IsString()
    @MaxLength(16)
    kpp?: string;
}

/** Поиск банка по БИК. */
export class RequisitesBankLookupDto {
    @ApiProperty({
        description: DOMAIN_DESCRIPTION,
        type: String,
        example: 'april-garant.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description: 'БИК банка: 9 цифр.',
        type: String,
        example: '044525225',
    })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    bic?: string;
}
