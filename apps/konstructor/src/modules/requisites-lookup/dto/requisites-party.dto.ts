import { ApiProperty } from '@nestjs/swagger';
import {
    DADATA_BANK_STATUSES,
    DADATA_BRANCH_TYPES,
    DADATA_ORG_STATUSES,
    DADATA_ORG_TYPES,
    type AddressParts,
    type BankRequisites,
    type DadataBankStatus,
    type DadataBranchType,
    type DadataOrgStatus,
    type DadataOrgType,
} from '@lib/dadata';
import { Type } from 'class-transformer';

/** Адрес организации по частям; значения с типом: «д 42», «г Москва». */
export class RequisitesAddressPartsDto implements AddressParts {
    @ApiProperty({
        description: 'Индекс.',
        type: String,
        nullable: true,
        example: '115088',
    })
    postalCode: string | null;

    @ApiProperty({
        description: 'Регион с типом.',
        type: String,
        nullable: true,
        example: 'г Москва',
    })
    region: string | null;

    @ApiProperty({
        description: 'Район с типом.',
        type: String,
        nullable: true,
        example: 'Люберецкий р-н',
    })
    area: string | null;

    @ApiProperty({
        description: 'Город с типом; у городов федерального значения пусто.',
        type: String,
        nullable: true,
        example: 'г Казань',
    })
    city: string | null;

    @ApiProperty({
        description: 'Населённый пункт с типом.',
        type: String,
        nullable: true,
        example: 'пгт Малаховка',
    })
    settlement: string | null;

    @ApiProperty({
        description: 'Улица с типом.',
        type: String,
        nullable: true,
        example: 'Волгоградский пр-кт',
    })
    street: string | null;

    @ApiProperty({
        description: 'Дом с типом.',
        type: String,
        nullable: true,
        example: 'д 42',
    })
    house: string | null;

    @ApiProperty({
        description: 'Корпус или строение с типом.',
        type: String,
        nullable: true,
        example: 'к 5',
    })
    block: string | null;

    @ApiProperty({
        description: 'Офис или квартира с типом.',
        type: String,
        nullable: true,
        example: 'помещ 1Н',
    })
    flat: string | null;

    @ApiProperty({
        description: 'Земельный участок с типом.',
        type: String,
        nullable: true,
        example: 'уч 5',
    })
    stead: string | null;

    @ApiProperty({
        description: 'Комната с типом.',
        type: String,
        nullable: true,
        example: 'ком 3',
    })
    room: string | null;
}

/** Организация или ИП из реестра: одна запись ответа поиска по ИНН. */
export class RequisitesPartyDto {
    @ApiProperty({
        description:
            'Тип: юридическое лицо или индивидуальный предприниматель; null, если реестр вернул неизвестный тип.',
        enum: Object.values(DADATA_ORG_TYPES),
        type: String,
        nullable: true,
        example: 'LEGAL',
    })
    type: DadataOrgType | null;

    @ApiProperty({
        description: 'Головная организация (MAIN) или филиал (BRANCH).',
        enum: Object.values(DADATA_BRANCH_TYPES),
        type: String,
        nullable: true,
        example: 'MAIN',
    })
    branchType: DadataBranchType | null;

    @ApiProperty({ description: 'ИНН.', type: String, example: '7719402047' })
    inn: string;

    @ApiProperty({
        description: 'КПП; у ИП нет.',
        type: String,
        nullable: true,
        example: '771901001',
    })
    kpp: string | null;

    @ApiProperty({
        description: 'ОГРН юрлица или ОГРНИП предпринимателя.',
        type: String,
        nullable: true,
        example: '1157746123456',
    })
    ogrn: string | null;

    @ApiProperty({
        description: 'Полное наименование.',
        type: String,
        nullable: true,
        example: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "РОМАШКА"',
    })
    fullName: string | null;

    @ApiProperty({
        description: 'Краткое наименование.',
        type: String,
        nullable: true,
        example: 'ООО "РОМАШКА"',
    })
    shortName: string | null;

    @ApiProperty({
        description: 'Организационно-правовая форма.',
        type: String,
        nullable: true,
        example: 'ООО',
    })
    opf: string | null;

    @ApiProperty({
        description: 'Юридический адрес одной строкой.',
        type: String,
        nullable: true,
        example: '115088, г Москва, Волгоградский пр-кт, д 42',
    })
    address: string | null;

    @ApiProperty({
        description: 'Адрес по частям; нет разбора в ответе реестра: пусто.',
        type: RequisitesAddressPartsDto,
        nullable: true,
    })
    @Type(() => RequisitesAddressPartsDto)
    addressParts: RequisitesAddressPartsDto | null;

    @ApiProperty({
        description: 'ФИО руководителя юрлица; у ИП пусто.',
        type: String,
        nullable: true,
        example: 'Иванов Иван Иванович',
    })
    directorName: string | null;

    @ApiProperty({
        description: 'Должность руководителя.',
        type: String,
        nullable: true,
        example: 'Генеральный директор',
    })
    directorPost: string | null;

    @ApiProperty({
        description: 'ФИО предпринимателя; у юрлица пусто.',
        type: String,
        nullable: true,
        example: 'Петров Пётр Петрович',
    })
    personName: string | null;

    @ApiProperty({
        description: 'ОКПО.',
        type: String,
        nullable: true,
        example: '12345678',
    })
    okpo: string | null;

    @ApiProperty({
        description: 'ОКТМО.',
        type: String,
        nullable: true,
        example: '45390000',
    })
    oktmo: string | null;

    @ApiProperty({
        description: 'Основной ОКВЭД.',
        type: String,
        nullable: true,
        example: '62.01',
    })
    okved: string | null;

    @ApiProperty({
        description:
            'Статус: ACTIVE, LIQUIDATING, LIQUIDATED, BANKRUPT, REORGANIZING; неизвестный статус даёт пусто.',
        type: String,
        enum: Object.values(DADATA_ORG_STATUSES),
        nullable: true,
        example: 'ACTIVE',
    })
    status: DadataOrgStatus | null;

    @ApiProperty({
        description: 'Дата регистрации, ISO (ГГГГ-ММ-ДД).',
        type: String,
        nullable: true,
        example: '2015-06-11',
    })
    registrationDate: string | null;
}

/** Ответ поиска организации: у юрлица с филиалами записей несколько. */
export class RequisitesLookupResponseDto {
    @ApiProperty({
        description: 'Найденные организации; ничего не найдено: пустой массив.',
        type: [RequisitesPartyDto],
    })
    @Type(() => RequisitesPartyDto)
    items: RequisitesPartyDto[];
}

/** Реквизиты банка. */
export class RequisitesBankDto implements BankRequisites {
    @ApiProperty({ description: 'БИК.', type: String, example: '044525225' })
    bic: string;

    @ApiProperty({
        description: 'Полное название банка.',
        type: String,
        nullable: true,
        example: 'ПАО СБЕРБАНК',
    })
    name: string | null;

    @ApiProperty({
        description: 'Краткое название банка.',
        type: String,
        nullable: true,
        example: 'ПАО Сбербанк',
    })
    shortName: string | null;

    @ApiProperty({
        description: 'Корреспондентский счёт.',
        type: String,
        nullable: true,
        example: '30101810400000000225',
    })
    correspondentAccount: string | null;

    @ApiProperty({
        description: 'Адрес банка.',
        type: String,
        nullable: true,
        example: '117997, г Москва, ул Вавилова, д 19',
    })
    address: string | null;

    @ApiProperty({
        description: 'SWIFT-код.',
        type: String,
        nullable: true,
        example: 'SABRRUMM',
    })
    swift: string | null;

    @ApiProperty({
        description: 'ИНН банка.',
        type: String,
        nullable: true,
        example: '7707083893',
    })
    inn: string | null;

    @ApiProperty({
        description: 'КПП банка.',
        type: String,
        nullable: true,
        example: '773601001',
    })
    kpp: string | null;

    @ApiProperty({
        description: 'Регистрационный номер банка в ЦБ.',
        type: String,
        nullable: true,
        example: '1481',
    })
    registrationNumber: string | null;

    @ApiProperty({
        description:
            'Статус банка: ACTIVE, LIQUIDATING, LIQUIDATED; неизвестный даёт пусто.',
        type: String,
        enum: Object.values(DADATA_BANK_STATUSES),
        nullable: true,
        example: 'ACTIVE',
    })
    status: DadataBankStatus | null;
}

/** Ответ поиска банка. */
export class RequisitesBankResponseDto {
    @ApiProperty({
        description: 'Банк по БИК; не найден: null.',
        type: RequisitesBankDto,
        nullable: true,
    })
    @Type(() => RequisitesBankDto)
    bank: RequisitesBankDto | null;
}
