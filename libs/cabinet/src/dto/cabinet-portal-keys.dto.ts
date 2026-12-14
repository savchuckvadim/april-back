import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type {
    PortalKeysInput,
    PortalKeysState,
    PortalVibeKeyState,
    PortalWebhookState,
} from '../portals/cabinet-portal-keys.service';

export class PortalWebhookStateDto implements PortalWebhookState {
    @ApiProperty({
        description: 'Вебхук портала задан.',
        type: Boolean,
        example: true,
    })
    set!: boolean;

    @ApiProperty({
        description:
            'Вебхук со скрытым кодом — чтобы узнать, какой задан. Сам код не отдаётся.',
        type: String,
        nullable: true,
        example: 'rest/1/…f123',
    })
    masked!: string | null;
}

export class PortalVibeKeyStateDto implements PortalVibeKeyState {
    @ApiProperty({
        description: 'Ключ VibeCode задан (сам ключ не отдаётся).',
        type: Boolean,
        example: false,
    })
    set!: boolean;
}

export class PortalKeysStateDto implements PortalKeysState {
    @ApiProperty({
        description: 'Входящий вебхук Битрикс24, которым ходит бэкенд.',
        type: PortalWebhookStateDto,
    })
    webhook!: PortalWebhookStateDto;

    @ApiProperty({
        description: 'Ключ VibeCode — распознавание и разбор звонков.',
        type: PortalVibeKeyStateDto,
    })
    vibeKey!: PortalVibeKeyStateDto;
}

export class SavePortalKeysDto implements PortalKeysInput {
    @ApiPropertyOptional({
        description:
            'Адрес входящего вебхука из Битрикс24 (https://портал.bitrix24.ru/rest/1/код/). Проверяется пробным вызовом.',
        type: String,
        example: 'https://client.bitrix24.ru/rest/1/abc123def456/',
    })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    webhook?: string;

    @ApiPropertyOptional({
        description:
            'Ключ VibeCode портала для распознавания и разбора звонков. Без пробелов; если поле не передано, сохранённый ключ остаётся.',
        type: String,
        example: 'vibe_xxxxxxxxxxxxxxxx',
    })
    @IsOptional()
    @IsString()
    @MaxLength(300)
    vibeKey?: string;
}
