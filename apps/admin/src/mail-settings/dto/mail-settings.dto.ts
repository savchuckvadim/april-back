import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsEmail,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
} from 'class-validator';
import {
    MAIL_SOURCES,
    MailSettingsStatus,
    MailSettingsUpdate,
    MailSource,
    MailTestOutcome,
} from '../mail-settings.types';

export class MailSettingsUpdateDto implements MailSettingsUpdate {
    @ApiProperty({
        description: 'Имя почтового сервера без https://, порта и пробелов.',
        type: String,
        example: 'smtp.yandex.ru',
    })
    @IsString()
    @IsNotEmpty({ message: 'Укажите почтовый сервер' })
    @MaxLength(255)
    host!: string;

    @ApiProperty({
        description: 'Порт сервера: 465 — SSL, 587 — STARTTLS.',
        type: Number,
        minimum: 1,
        maximum: 65535,
        example: 465,
    })
    @IsInt({ message: 'Порт — целое число' })
    @Min(1)
    @Max(65535)
    port!: number;

    @ApiProperty({
        description: 'Полный адрес ящика, под которым уходят письма.',
        type: String,
        example: 'name@example.ru',
    })
    @IsString()
    @IsNotEmpty({ message: 'Укажите адрес ящика' })
    @MaxLength(255)
    login!: string;

    @ApiPropertyOptional({
        description:
            'Пароль приложения. Пусто — оставить сохранённый, если сервер и ящик не менялись.',
        type: String,
        nullable: true,
        example: 'пароль приложения',
    })
    @IsOptional()
    @IsString()
    @MaxLength(255)
    password?: string | null;

    @ApiPropertyOptional({
        description: 'Адрес отправителя писем. Пусто — как ящик.',
        type: String,
        nullable: true,
        example: 'name@example.ru',
    })
    @IsOptional()
    @IsString()
    @MaxLength(255)
    from?: string | null;
}

export class MailSettingsStatusDto implements MailSettingsStatus {
    @ApiProperty({
        description: 'Есть всё, чтобы отправлять: сервер, порт, ящик, пароль.',
        type: Boolean,
        example: true,
    })
    configured!: boolean;

    @ApiProperty({
        description:
            'Откуда взят сервер: из админки, из окружения или не задан.',
        enum: MAIL_SOURCES,
        example: 'admin',
    })
    source!: MailSource;

    @ApiProperty({
        description: 'Почтовый сервер.',
        type: String,
        nullable: true,
        example: 'smtp.yandex.ru',
    })
    host!: string | null;

    @ApiProperty({
        description: 'Порт почтового сервера.',
        type: Number,
        nullable: true,
        example: 465,
    })
    port!: number | null;

    @ApiProperty({
        description: 'Шифрование сразу при соединении (порт 465).',
        type: Boolean,
        example: true,
    })
    secure!: boolean;

    @ApiProperty({
        description: 'Ящик.',
        type: String,
        nullable: true,
        example: 'name@example.ru',
    })
    login!: string | null;

    @ApiProperty({
        description: 'Пароль задан; сам пароль не отдаётся.',
        type: Boolean,
        example: true,
    })
    passwordSet!: boolean;

    @ApiProperty({
        description: 'Адрес отправителя писем.',
        type: String,
        nullable: true,
        example: 'name@example.ru',
    })
    from!: string | null;

    @ApiProperty({
        description: 'Что в настройке почты не так.',
        type: [String],
        example: [],
    })
    warnings!: string[];

    @ApiProperty({
        description: 'На сервере есть запасные значения из окружения.',
        type: Boolean,
        example: false,
    })
    envAvailable!: boolean;

    @ApiProperty({
        description: 'Когда почту меняли в админке.',
        type: String,
        nullable: true,
        example: '2026-12-26T10:00:00.000Z',
    })
    updatedAt!: string | null;

    @ApiProperty({
        description: 'Кто менял почту в админке.',
        type: String,
        nullable: true,
        example: 'admin',
    })
    updatedBy!: string | null;
}

export class MailSettingsTestDto {
    @ApiProperty({
        description: 'Адрес, на который отправить тестовое письмо.',
        type: String,
        example: 'name@example.ru',
    })
    @IsEmail({}, { message: 'Укажите email, например name@example.ru' })
    @MaxLength(255)
    email!: string;
}

export class MailSettingsTestResultDto implements MailTestOutcome {
    @ApiProperty({
        description: 'Письмо принято почтовым сервером.',
        type: Boolean,
        example: true,
    })
    ok!: boolean;

    @ApiProperty({
        description: 'Что произошло и что сделать.',
        type: String,
        example:
            'Письмо отправлено на name@example.ru — проверьте ящик (и папку «Спам»).',
    })
    message!: string;

    @ApiProperty({
        description:
            'Сетевая диагностика, если соединиться не удалось: адреса сервера и порты 465/587.',
        type: [String],
        example: ['порт 587: открыт'],
    })
    details!: string[];
}
