import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    IsEmail,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    MaxLength,
    Min,
    ValidateIf,
} from 'class-validator';
import type { StartedConnection } from '../admin/connections/cabinet-connection-start.service';
import { emptyToNull } from './cabinet-organization.dto';

export class StartConnectionDto {
    @ApiProperty({
        description:
            'Домен портала Битрикс24 в любом виде — с https://, с путём или без; приводится к «company.bitrix24.ru». Коробочный портал со своим доменом допустим.',
        type: String,
        example: 'https://company.bitrix24.ru/',
    })
    @IsString()
    @IsNotEmpty({ message: 'Укажите домен портала' })
    @MaxLength(500)
    domain!: string;

    @ApiProperty({
        description:
            'ID организации-клиента, если она уже есть; не передан — организация ищется по email или создаётся.',
        type: Number,
        required: false,
        example: 6,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    clientId?: number;

    @ApiProperty({
        description:
            'Название новой организации; обязательно, если не передан clientId.',
        type: String,
        required: false,
        example: 'Альфа-Центр',
    })
    @ValidateIf((dto: StartConnectionDto) => dto.clientId == null)
    @IsString()
    @IsNotEmpty({
        message: 'Укажите название организации или выберите её из списка',
    })
    @MaxLength(255)
    clientName?: string;

    @ApiProperty({
        description:
            'Email организации, уникален на всю базу. Организация с таким email уже есть — берётся она; пусто — без email.',
        type: String,
        nullable: true,
        required: false,
        example: 'director@alfacentr.ru',
    })
    @Transform(emptyToNull)
    @IsOptional()
    @IsEmail({}, { message: 'Email вида name@example.ru или пусто' })
    @MaxLength(255)
    clientEmail?: string | null;
}

export class StartedConnectionDto implements StartedConnection {
    @ApiProperty({ description: 'ID портала.', type: Number, example: 12 })
    portalId!: number;

    @ApiProperty({
        description: 'Домен портала в приведённом виде.',
        type: String,
        example: 'company.bitrix24.ru',
    })
    domain!: string;

    @ApiProperty({
        description: 'ID организации-клиента портала.',
        type: Number,
        example: 6,
    })
    clientId!: number;

    @ApiProperty({
        description: 'Название организации-клиента портала.',
        type: String,
        example: 'Альфа-Центр',
    })
    clientName!: string;

    @ApiProperty({
        description:
            'true — организация создана этим запросом; false — взята существующая.',
        type: Boolean,
        example: true,
    })
    createdClient!: boolean;

    @ApiProperty({
        description:
            'true — портал заведён этим запросом; false — такой портал уже был.',
        type: Boolean,
        example: true,
    })
    createdPortal!: boolean;
}
