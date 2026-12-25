import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { EmailConfirmState } from '../session/cabinet-email-confirm.service';

export class CabinetEmailConfirmStateDto implements EmailConfirmState {
    @ApiProperty({
        description: 'Ссылка действует: можно показывать кнопку «Подтвердить».',
        type: Boolean,
        example: true,
    })
    valid!: boolean;

    @ApiProperty({
        description:
            'Какую почту подтверждаем, с маской; null — ссылка не действует.',
        type: String,
        nullable: true,
        example: 'i***@company.ru',
    })
    emailMasked!: string | null;
}

export class CabinetConfirmEmailDto {
    @ApiProperty({
        description: 'Токен из ссылки подтверждения почты.',
        type: String,
        example: '3f9a…c1',
        maxLength: 200,
    })
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    token!: string;
}
