import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Length, MaxLength } from 'class-validator';
import {
    CABINET_PASSWORD_MAX_LENGTH,
    CABINET_PASSWORD_MIN_LENGTH,
} from '../infrastructure/password-hasher';

export class CabinetChangePasswordDto {
    @ApiProperty({
        description: 'Текущий пароль учётной записи.',
        type: String,
        example: 'Пароль2026',
    })
    @IsString()
    @IsNotEmpty({ message: 'Укажите текущий пароль' })
    @MaxLength(CABINET_PASSWORD_MAX_LENGTH, {
        message: 'Текущий пароль неверный',
    })
    currentPassword!: string;

    @ApiProperty({
        description: `Новый пароль: от ${CABINET_PASSWORD_MIN_LENGTH} до ${CABINET_PASSWORD_MAX_LENGTH} символов, хотя бы одна цифра и одна буква.`,
        type: String,
        example: 'НовыйПароль2027',
    })
    @IsString()
    @Length(CABINET_PASSWORD_MIN_LENGTH, CABINET_PASSWORD_MAX_LENGTH, {
        message: `Пароль — от ${CABINET_PASSWORD_MIN_LENGTH} до ${CABINET_PASSWORD_MAX_LENGTH} символов`,
    })
    newPassword!: string;
}

export class CabinetPasswordSavedDto {
    @ApiProperty({
        description: 'Пароль сохранён.',
        type: Boolean,
        example: true,
    })
    ok!: boolean;

    @ApiProperty({
        description:
            'Вход открыт сразу: refresh-токен поставлен в httpOnly-cookie, access-токен фронт берёт ручкой refresh. false — открытых порталов у учётки нет, войти пока нельзя.',
        type: Boolean,
        example: true,
    })
    signedIn!: boolean;
}
