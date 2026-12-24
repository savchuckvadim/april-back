import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { KPI_DAY_STORE_DAY_PATTERN } from '@lib/kpi-day-store';

const trimLower = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim().toLowerCase() : value;

const trim = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value;

/** Портал — вход «Проверить доступ». */
export class KpiSheetDomainDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, для которого проверяется доступ к ' +
            'Google-таблице клиента из его настроек.',
        example: 'alfacentr.bitrix24.ru',
        type: String,
    })
    @Transform(trimLower)
    @IsString()
    @IsNotEmpty({ message: 'domain обязателен' })
    domain: string;
}

/** Портал и период — состояние записи по дням. */
export class KpiSheetStatusQueryDto extends KpiSheetDomainDto {
    @ApiProperty({
        description:
            'Первый день периода YYYY-MM-DD включительно — местный день ' +
            'портала (день строки на листе).',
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
        description: 'Последний день периода YYYY-MM-DD включительно.',
        example: '2026-12-21',
        type: String,
    })
    @Transform(trim)
    @IsString()
    @Matches(KPI_DAY_STORE_DAY_PATTERN, {
        message: 'to: ожидается день YYYY-MM-DD в 2020–2100 годах',
    })
    to: string;
}

/** «Записать сейчас»: портал и, по желанию, дни. */
export class KpiSheetWriteDto extends KpiSheetDomainDto {
    @ApiPropertyOptional({
        description:
            'Первый день записи YYYY-MM-DD (местный день портала). Не задан ' +
            'вместе с to — пишется окно ночной записи: от «сегодня минус N» ' +
            'по вчера. Задаются оба края или ни одного; не шире 62 дней.',
        example: '2026-12-18',
        type: String,
    })
    @IsOptional()
    @Transform(trim)
    @IsString()
    @Matches(KPI_DAY_STORE_DAY_PATTERN, {
        message: 'from: ожидается день YYYY-MM-DD в 2020–2100 годах',
    })
    from?: string;

    @ApiPropertyOptional({
        description:
            'Последний день записи YYYY-MM-DD включительно; сегодняшний ' +
            'день пишется после дочитки хранилища.',
        example: '2026-12-20',
        type: String,
    })
    @IsOptional()
    @Transform(trim)
    @IsString()
    @Matches(KPI_DAY_STORE_DAY_PATTERN, {
        message: 'to: ожидается день YYYY-MM-DD в 2020–2100 годах',
    })
    to?: string;
}
