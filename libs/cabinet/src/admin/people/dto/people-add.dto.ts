import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsIn,
    IsOptional,
    IsString,
    Matches,
    MaxLength,
    ValidateNested,
} from 'class-validator';
import {
    CABINET_ASSIGNABLE_ROLES,
    type CabinetAssignableRole,
} from '../../../domain/cabinet.constants';
import {
    type AddPersonInput,
    PEOPLE_ADD_LIMIT,
    PEOPLE_LETTERS,
    type PeopleLetter,
} from '../cabinet-people-add.service';
import { BITRIX_USER_ID, BITRIX_USER_ID_MESSAGE } from './bitrix-user-id';
import { PersonDto } from './people.dto';

/**
 * Один человек. Почта и имя проверяются при заведении, а не здесь: опечатка
 * у одного не должна отклонять всю пачку.
 */
export class AddPersonDto implements AddPersonInput {
    @ApiPropertyOptional({
        description:
            'ID пользователя Битрикс24 — тогда, открыв приложение в Битриксе, человек сразу получит свои права.',
        type: String,
        example: '447',
    })
    @IsOptional()
    @IsString()
    @Matches(BITRIX_USER_ID, { message: BITRIX_USER_ID_MESSAGE })
    bitrixUserId?: string;

    @ApiProperty({
        description: 'Email — с ним человек входит в кабинет.',
        type: String,
        example: 'smirnova@company.ru',
        maxLength: 255,
    })
    @IsString()
    @MaxLength(255)
    email!: string;

    @ApiProperty({
        description: 'Имя.',
        type: String,
        example: 'Анна',
        maxLength: 255,
    })
    @IsString()
    @MaxLength(255)
    firstName!: string;

    @ApiProperty({
        description: 'Фамилия.',
        type: String,
        example: 'Смирнова',
        maxLength: 255,
    })
    @IsString()
    @MaxLength(255)
    lastName!: string;

    @ApiPropertyOptional({
        description:
            'Роль: director — директор, dept_head — руководитель отдела, group_head — руководитель группы, member — сотрудник. Не указана — новый станет сотрудником, заведённый раньше останется при своей роли. Владельцу роль не меняется.',
        type: String,
        enum: CABINET_ASSIGNABLE_ROLES,
        example: 'dept_head',
    })
    @IsOptional()
    @IsIn(CABINET_ASSIGNABLE_ROLES)
    role?: CabinetAssignableRole;
}

export class AddPeopleDto {
    @ApiProperty({
        description: `Кого завести: от 1 до ${PEOPLE_ADD_LIMIT} человек.`,
        type: [AddPersonDto],
        minItems: 1,
        maxItems: PEOPLE_ADD_LIMIT,
    })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => AddPersonDto)
    people!: AddPersonDto[];

    @ApiProperty({
        description:
            'Какое письмо отправить: password — ссылка «задать пароль» (учётке с паролем не выпускается), confirm — ссылка подтверждения почты, none — никакого.',
        type: String,
        enum: PEOPLE_LETTERS,
        example: 'password',
    })
    @IsIn(PEOPLE_LETTERS)
    letter!: PeopleLetter;
}

export class PersonLinkDto {
    @ApiProperty({
        description:
            'Одноразовая ссылка. Письмо не ушло — передайте её человеку сами.',
        type: String,
        example: 'https://bitrix.april-app.ru/auth/confirm-email/3f9a…c1',
    })
    url!: string;

    @ApiProperty({
        description: 'До какого времени действует (ISO).',
        type: String,
        example: '2027-01-01T09:00:00.000Z',
    })
    expiresAt!: string;

    @ApiProperty({
        description: 'Письмо принято почтовым сервером.',
        type: Boolean,
        example: true,
    })
    emailSent!: boolean;
}

export class AddPersonResultDto {
    @ApiProperty({
        description: 'Email из запроса (строчными буквами).',
        type: String,
        example: 'smirnova@company.ru',
    })
    email!: string;

    @ApiProperty({
        description:
            'ID пользователя Битрикс24 из запроса; null — не присылали.',
        type: String,
        nullable: true,
        example: '447',
    })
    bitrixUserId!: string | null;

    @ApiProperty({
        description: 'Человек заведён.',
        type: Boolean,
        example: true,
    })
    ok!: boolean;

    @ApiProperty({
        description: 'Почему не получилось; null — всё в порядке.',
        type: String,
        nullable: true,
        example: null,
    })
    error!: string | null;

    @ApiProperty({
        description: 'Строка человека после заведения; null — не заведён.',
        type: PersonDto,
        nullable: true,
    })
    person!: PersonDto | null;

    @ApiProperty({
        description:
            'Выпущенная ссылка — есть, даже если письмо не ушло; null — письмо не просили, пароль у учётки уже есть или человек не заведён.',
        type: PersonLinkDto,
        nullable: true,
    })
    link!: PersonLinkDto | null;
}

export class AddPeopleResultDto {
    @ApiProperty({
        description: 'Итог по каждому человеку, в порядке запроса.',
        type: [AddPersonResultDto],
    })
    results!: AddPersonResultDto[];
}
