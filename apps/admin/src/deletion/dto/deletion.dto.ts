import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type {
    DeletionCheck,
    DeletionItem,
    DeletionResult,
} from '../deletion.types';

export class DeletePortalDto {
    @ApiProperty({
        description:
            'Домен портала целиком, как в проверке перед удалением, — подтверждение, что удаляют именно его.',
        type: String,
        example: 'company.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty({ message: 'Введите домен портала' })
    @MaxLength(255)
    domain!: string;
}

export class DeleteClientDto {
    @ApiProperty({
        description:
            'Название организации целиком, как в проверке перед удалением, — подтверждение, что удаляют именно её.',
        type: String,
        example: 'Альфа-Центр',
    })
    @IsString()
    @IsNotEmpty({ message: 'Введите название клиента' })
    @MaxLength(255)
    name!: string;
}

export class DeletionItemDto implements DeletionItem {
    @ApiProperty({
        description: 'Что привязано.',
        type: String,
        example: 'Сотрудники в кабинете',
    })
    title!: string;

    @ApiProperty({ description: 'Сколько.', type: Number, example: 3 })
    count!: number;

    @ApiProperty({
        description:
            'true — на самом деле больше, чем в count: точное число не считалось.',
        type: Boolean,
        example: false,
    })
    more!: boolean;

    @ApiProperty({
        description: 'Что с этим сделать или о чём помнить.',
        type: String,
        nullable: true,
        example: 'Уберите их в разделе портала «Ключи».',
    })
    hint!: string | null;
}

export class DeletionCheckDto implements DeletionCheck {
    @ApiProperty({
        description: 'ID портала или клиента.',
        type: Number,
        example: 7,
    })
    id!: number;

    @ApiProperty({
        description:
            'Домен портала или название клиента — его вводят для подтверждения.',
        type: String,
        example: 'company.bitrix24.ru',
    })
    title!: string;

    @ApiProperty({
        description: 'Удалить можно: ничего не мешает.',
        type: Boolean,
        example: true,
    })
    canDelete!: boolean;

    @ApiProperty({
        description: 'Что мешает удалить; пусто — ничего.',
        type: [DeletionItemDto],
    })
    blockers!: DeletionItemDto[];

    @ApiProperty({
        description: 'Что исчезнет вместе с записью.',
        type: [DeletionItemDto],
    })
    removable!: DeletionItemDto[];
}

export class DeletionResultDto implements DeletionResult {
    @ApiProperty({
        description: 'ID удалённого портала или клиента.',
        type: Number,
        example: 7,
    })
    id!: number;

    @ApiProperty({
        description: 'Домен портала или название клиента.',
        type: String,
        example: 'company.bitrix24.ru',
    })
    title!: string;

    @ApiProperty({
        description: 'Что исчезло вместе с записью.',
        type: [DeletionItemDto],
    })
    removed!: DeletionItemDto[];
}
