import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    IsBoolean,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
} from 'class-validator';

/**
 * Форма дня периода: годы 2020–2100 (дальше — опечатка, а 9999-12-31
 * подвешивал перебор дней), месяц 01–12, число 01–31; существование даты
 * проверяет сервис.
 */
export const KPI_DAY_STORE_DAY_PATTERN =
    /^(20[2-9]\d|2100)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const trimLower = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim().toLowerCase() : value;

const trim = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value;

/**
 * Портал и период в днях — общий вход ручек хранилища показателей по дням
 * (query у состояния, тело у загрузки истории и перечитки).
 */
export class KpiDayStorePeriodDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, по которому идёт операция.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    @Transform(trimLower)
    @IsString()
    @IsNotEmpty({ message: 'domain обязателен' })
    domain: string;

    @ApiProperty({
        description:
            'Первый день периода YYYY-MM-DD включительно — день по местному ' +
            'времени портала (как дата события в записи списка «ОП KPI»).',
        example: '2026-12-01',
        type: String,
    })
    @Transform(trim)
    @IsString()
    @Matches(KPI_DAY_STORE_DAY_PATTERN, {
        message: 'from: ожидается день YYYY-MM-DD в 2020–2100 годах',
    })
    from: string;

    @ApiProperty({
        description:
            'Последний день периода YYYY-MM-DD включительно (местное время ' +
            'портала).',
        example: '2026-12-14',
        type: String,
    })
    @Transform(trim)
    @IsString()
    @Matches(KPI_DAY_STORE_DAY_PATTERN, {
        message: 'to: ожидается день YYYY-MM-DD в 2020–2100 годах',
    })
    to: string;
}

/** Перечитка дней: период и обход защиты от пустой выгрузки. */
export class KpiDayStoreResyncDto extends KpiDayStorePeriodDto {
    @ApiPropertyOptional({
        description:
            'Записать прочитанное, даже если Битрикс отдал за день пусто или ' +
            'резко меньше, чем лежит в хранилище (обычно такая выгрузка — ' +
            'сбой, и день помечается ошибкой без удаления строк). Ставить, ' +
            'только когда записи действительно удалены в Битриксе.',
        example: false,
        type: Boolean,
        default: false,
    })
    @IsOptional()
    @IsBoolean()
    force?: boolean;
}
