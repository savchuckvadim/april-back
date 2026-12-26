import { ApiProperty, OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
    IsEmail,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    MaxLength,
    Min,
    ValidateIf,
    ValidateNested,
} from 'class-validator';
import type { ConnectionOwnerInput } from '../admin/connections/cabinet-connection-owner.service';
import type { StartedConnection } from '../admin/connections/cabinet-connection-start.service';
import {
    OWNER_LINK_KINDS,
    type OwnerLinkKind,
    type StartedConnectionOwner,
    type StartedOwnerLink,
} from '../admin/connections/connection-owner.view';
import {
    AddPersonDto,
    PersonLinkDto,
} from '../admin/people/dto/people-add.dto';
import { emptyToNull } from './cabinet-organization.dto';

/**
 * Владелец кабинета — как человек в разделе «Сотрудники», но без роли.
 * Почта и имя проверяются при заведении: так ошибка приходит словами.
 */
export class StartConnectionOwnerDto
    extends OmitType(AddPersonDto, ['role'] as const)
    implements ConnectionOwnerInput {}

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
            'Email организации, уникален на всю базу. Организация с таким email уже есть — берётся она. Пусто — новой организации достаётся email владельца, а без владельца она заводится без email.',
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

    @ApiProperty({
        description:
            'Владелец кабинета портала: ему уйдёт письмо со ссылкой, по которой он задаст пароль и этим подтвердит почту. Не передан — владельца заводят позже, в шаге «Владелец кабинета».',
        type: StartConnectionOwnerDto,
        required: false,
    })
    @IsOptional()
    @Type(() => StartConnectionOwnerDto)
    @ValidateNested()
    owner?: StartConnectionOwnerDto;
}

export class StartedOwnerLinkDto
    extends PersonLinkDto
    implements StartedOwnerLink
{
    @ApiProperty({
        description:
            'Что человек сделает по ссылке: password — задаст пароль и этим подтвердит почту; confirm — подтвердит почту, пароль у него уже есть.',
        type: String,
        enum: OWNER_LINK_KINDS,
        example: 'password',
    })
    kind!: OwnerLinkKind;
}

export class StartedConnectionOwnerDto implements StartedConnectionOwner {
    @ApiProperty({
        description:
            'ID членства (portal_users.id) — адрес действий над владельцем: новая ссылка, связь с сотрудником Битрикс24.',
        type: String,
        example: '6f1c2b8e-3a1d-4c5e-9b7a-2d4e6f8a0b1c',
    })
    membershipId!: string;

    @ApiProperty({
        description: 'Фамилия и имя владельца.',
        type: String,
        example: 'Смирнова Анна',
    })
    name!: string;

    @ApiProperty({
        description: 'Email владельца (строчными буквами).',
        type: String,
        example: 'smirnova@company.ru',
    })
    email!: string;

    @ApiProperty({
        description:
            'true — назначен этим запросом; false — этот человек уже был владельцем, ничего не изменилось.',
        type: Boolean,
        example: true,
    })
    created!: boolean;

    @ApiProperty({
        description: 'Владелец подтвердил свою почту.',
        type: Boolean,
        example: false,
    })
    emailVerified!: boolean;

    @ApiProperty({
        description:
            'Выпущенная ссылка — есть, даже если письмо не ушло; null — подтверждать нечего или этот человек уже был владельцем.',
        type: StartedOwnerLinkDto,
        nullable: true,
    })
    link!: StartedOwnerLinkDto | null;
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

    @ApiProperty({
        description:
            'Владелец кабинета портала; null — в запросе владельца не было.',
        type: StartedConnectionOwnerDto,
        nullable: true,
    })
    owner!: StartedConnectionOwnerDto | null;
}
