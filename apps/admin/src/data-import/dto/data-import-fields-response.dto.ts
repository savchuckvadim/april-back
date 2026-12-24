import { ApiProperty } from '@nestjs/swagger';
import {
    IMPORT_FIELD_ENTITIES,
    IMPORT_FIELD_KINDS,
    IMPORT_FIELD_STATUSES,
    IMPORT_FIELD_TARGETS,
    ImportFieldCandidate,
    ImportFieldEntity,
    ImportFieldKind,
    ImportFieldMappingState,
    ImportFieldStatus,
    ImportFieldTarget,
    ImportOwnFieldState,
} from '@lib/data-import';

export class DataImportOwnFieldDto implements ImportOwnFieldState {
    @ApiProperty({
        description: 'Код нашего поля в типизации portal-lib.',
        example: 'op_import_region',
        type: String,
    })
    code: string;

    @ApiProperty({
        description: 'Название нашего поля, с которым оно ставится на портал.',
        example: 'Регион',
        type: String,
    })
    name: string;

    @ApiProperty({
        description: 'Тип UF-поля Битрикса: string, money или enumeration.',
        example: 'string',
        type: String,
    })
    type: string;

    @ApiProperty({
        description: 'Множественное ли поле.',
        example: false,
        type: Boolean,
    })
    multiple: boolean;

    @ApiProperty({
        description:
            'UF-имя нашего поля: из модели портала, если оно туда записано, ' +
            'иначе — каким оно станет после установки.',
        example: 'UF_CRM_OP_IMPORT_REGION',
        type: String,
    })
    fieldName: string;

    @ApiProperty({
        description:
            'Поле с этим UF-именем есть среди полей той сущности, чья ' +
            'колонка (компании или контакта).',
        example: true,
        type: Boolean,
    })
    onPortal: boolean;

    @ApiProperty({
        description:
            'Поле записано в модель портала — по ней импорт находит наше поле.',
        example: true,
        type: Boolean,
    })
    inPortalModel: boolean;

    @ApiProperty({
        description:
            'Наше поле стоит, подходит по типу и есть в модели — импорт ' +
            'пишет в него, если колонка не сопоставлена с другим полем.',
        example: true,
        type: Boolean,
    })
    installed: boolean;
}

export class DataImportFieldMappingDto implements ImportFieldMappingState {
    @ApiProperty({
        description: 'UF-имя поля портала из настройки карты полей.',
        example: 'UF_CRM_1791463469310',
        type: String,
    })
    fieldName: string;

    @ApiProperty({
        description: 'Название поля на портале; поля на портале нет — null.',
        example: 'Регион (ОП Ростов)',
        type: String,
        nullable: true,
    })
    title: string | null;

    @ApiProperty({
        description: 'Тип поля на портале; поля нет — null.',
        example: 'string',
        type: String,
        nullable: true,
    })
    type: string | null;

    @ApiProperty({
        description: 'Множественное ли поле на портале.',
        example: false,
        type: Boolean,
    })
    multiple: boolean;

    @ApiProperty({
        description: 'Поле есть на портале.',
        example: true,
        type: Boolean,
    })
    exists: boolean;

    @ApiProperty({
        description: 'Поле подходит колонке по типу и множественности.',
        example: true,
        type: Boolean,
    })
    compatible: boolean;
}

export class DataImportFieldCandidateDto implements ImportFieldCandidate {
    @ApiProperty({
        description: 'UF-имя поля компании или контакта портала.',
        example: 'UF_CRM_1791463469310',
        type: String,
    })
    fieldName: string;

    @ApiProperty({
        description: 'Название поля на портале (подпись в форме сущности).',
        example: 'Регион (ОП Ростов)',
        type: String,
    })
    title: string;
}

export class DataImportFieldRowDto {
    @ApiProperty({
        description: 'Колонка импорта (цель карты полей).',
        enum: IMPORT_FIELD_TARGETS,
        example: 'region',
        type: String,
    })
    column: ImportFieldTarget;

    @ApiProperty({
        description:
            'Чьё это поле: company — компании, contact — контакта. По нему ' +
            'колонки делятся на два раздела страницы.',
        enum: IMPORT_FIELD_ENTITIES,
        example: 'company',
        type: String,
    })
    entity: ImportFieldEntity;

    @ApiProperty({
        description: 'Название колонки по-русски.',
        example: 'Регион',
        type: String,
    })
    label: string;

    @ApiProperty({
        description: 'Какой вид поля нужен колонке.',
        enum: IMPORT_FIELD_KINDS,
        example: 'string',
        type: String,
    })
    kind: ImportFieldKind;

    @ApiProperty({
        description:
            'Состояние: our_installed — стоит наше поле; mapped — ' +
            'сопоставлена с полем портала; missing — поля нет, колонка ' +
            'пропускается; mapped_broken — сопоставлена, но поля нет или ' +
            'тип не подходит.',
        enum: IMPORT_FIELD_STATUSES,
        example: 'mapped',
        type: String,
    })
    status: ImportFieldStatus;

    @ApiProperty({
        description: 'Что не так — словами; всё в порядке — null.',
        example: null,
        type: String,
        nullable: true,
    })
    problem: string | null;

    @ApiProperty({
        description:
            'Можно поставить наше поле этой колонки (оно есть, ещё не стоит ' +
            'и не мешает поле с тем же именем другого типа).',
        example: false,
        type: Boolean,
    })
    canInstall: boolean;

    @ApiProperty({
        description: 'Наше поле колонки; у колонки своего поля нет — null.',
        type: DataImportOwnFieldDto,
        nullable: true,
    })
    ownField: DataImportOwnFieldDto | null;

    @ApiProperty({
        description: 'Текущее сопоставление из настройки; нет — null.',
        type: DataImportFieldMappingDto,
        nullable: true,
    })
    mapping: DataImportFieldMappingDto | null;

    @ApiProperty({
        description:
            'Поля портала той же сущности (компании или контакта), ' +
            'подходящие колонке по типу.',
        type: [DataImportFieldCandidateDto],
    })
    candidates: DataImportFieldCandidateDto[];
}

export class DataImportFieldsResponseDto {
    @ApiProperty({
        description: 'Домен портала.',
        example: 'garantservisvoronezh.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Колонки импорта в порядке реестра.',
        type: [DataImportFieldRowDto],
    })
    rows: DataImportFieldRowDto[];

    @ApiProperty({
        description:
            'Что в сохранённой карте полей не разобралось (импорт эти ' +
            'записи пропускает; при следующем сохранении они уберутся).',
        type: [String],
        example: [],
    })
    warnings: string[];
}

export class DataImportFieldInstallResponseDto {
    @ApiProperty({
        description:
            'true — поле поставлено; false — уже стояло, на портале ничего ' +
            'не менялось.',
        example: true,
        type: Boolean,
    })
    changed: boolean;

    @ApiProperty({
        description: 'UF-имя нашего поля на портале.',
        example: 'UF_CRM_OP_IMPORT_AMOUNT',
        type: String,
    })
    fieldName: string;

    @ApiProperty({
        description: 'Колонка после установки.',
        type: DataImportFieldRowDto,
    })
    row: DataImportFieldRowDto;
}
