import { ApiProperty } from '@nestjs/swagger';
import {
    APP_FEATURE_CODES,
    APP_FEATURE_COMPOSITIONS,
    APP_PART_CODES,
    type AppFeatureCode,
    type AppFeatureComposition,
    type AppPartCode,
} from '@lib/portal-lib/store/app-settings';
import {
    PEOPLE_LIST_CODES,
    type PeopleListCode,
} from '../../people/people-lists.registry';
import {
    FEATURE_REQUIREMENT_KINDS,
    FEATURE_REQUIREMENT_STATUSES,
    FEATURE_STATUSES,
    type FeatureInstall,
    type FeatureLink,
    type FeaturePartView,
    type FeatureRecipients,
    type FeatureRequirement,
    type FeatureRequirementKind,
    type FeatureRequirementStatus,
    type FeatureStatus,
    type FeatureView,
    type PortalFeatures,
} from '../features.constants';

export class FeaturePartDto implements FeaturePartView {
    @ApiProperty({
        description:
            'Код части приложения: sales — отдел продаж, service — отдел сервиса.',
        type: String,
        enum: APP_PART_CODES,
        example: 'sales',
    })
    code!: AppPartCode;

    @ApiProperty({
        description: 'Название части по-русски.',
        type: String,
        example: 'Отдел продаж',
    })
    title!: string;

    @ApiProperty({
        description:
            'Часть включена порталу. На состояние самих возможностей не влияет.',
        type: Boolean,
        example: true,
    })
    enabled!: boolean;
}

export class FeatureLinkDto implements FeatureLink {
    @ApiProperty({
        description: 'Подпись ссылки.',
        type: String,
        example: 'Настройки портала',
    })
    title!: string;

    @ApiProperty({
        description: 'Путь админки с подставленным ID портала.',
        type: String,
        example: '/portal/12/app-settings#group-xo_rescue',
    })
    href!: string;
}

export class FeatureRequirementDto implements FeatureRequirement {
    @ApiProperty({
        description:
            'Что нужно: widget — виджет на портале; settings — группа настроек; entities — поля, списки и смарт-процессы части.',
        type: String,
        enum: FEATURE_REQUIREMENT_KINDS,
        example: 'settings',
    })
    kind!: FeatureRequirementKind;

    @ApiProperty({
        description: 'Название требования для показа в админке.',
        type: String,
        example: 'Настройки: Подстраховка ХО',
    })
    title!: string;

    @ApiProperty({
        description:
            'Состояние по базе: ok — стоит или включено; todo — нужно сделать; unknown — по базе не видно.',
        type: String,
        enum: FEATURE_REQUIREMENT_STATUSES,
        example: 'todo',
    })
    status!: FeatureRequirementStatus;

    @ApiProperty({
        description: 'Пояснение по-русски; null — добавить нечего.',
        type: String,
        nullable: true,
        example: 'выключено',
    })
    detail!: string | null;

    @ApiProperty({
        description: 'Где это ставится сегодня; null — ссылки нет.',
        type: FeatureLinkDto,
        nullable: true,
    })
    link!: FeatureLinkDto | null;
}

export class FeatureRecipientsDto implements FeatureRecipients {
    @ApiProperty({
        description: 'Код рассылки — как на вкладке портала «Сотрудники».',
        type: String,
        enum: PEOPLE_LIST_CODES,
        example: 'deal_audit',
    })
    code!: PeopleListCode;

    @ApiProperty({
        description: 'Название рассылки.',
        type: String,
        example: 'Аудит сделок: общая сводка',
    })
    title!: string;

    @ApiProperty({
        description: 'Сколько сотрудников портала её получают.',
        type: Number,
        example: 3,
    })
    count!: number;
}

export class FeatureInstallDto implements FeatureInstall {
    @ApiProperty({
        description: 'Доступна ли установка одной кнопкой; пока всегда false.',
        type: Boolean,
        example: false,
    })
    available!: false;

    @ApiProperty({
        description: 'Подсказка к неактивной кнопке.',
        type: String,
        example: 'Установка одной кнопкой появится позже',
    })
    note!: string;
}

export class FeatureDto implements FeatureView {
    @ApiProperty({
        description: 'Постоянный код возможности.',
        type: String,
        enum: APP_FEATURE_CODES,
        example: 'xo_rescue',
    })
    code!: AppFeatureCode;

    @ApiProperty({
        description: 'Код части приложения, к которой относится возможность.',
        type: String,
        enum: APP_PART_CODES,
        example: 'sales',
    })
    part!: AppPartCode;

    @ApiProperty({
        description: 'Название возможности по-русски.',
        type: String,
        example: 'Подстраховка холодного обзвона',
    })
    title!: string;

    @ApiProperty({
        description: 'Что возможность делает, одной фразой.',
        type: String,
        example: 'Досылает холодные обзвоны, которые не дошли.',
    })
    description!: string;

    @ApiProperty({
        description:
            'Известен ли состав: known — хватает перечисленных виджетов и настроек; draft — состав уточняется.',
        type: String,
        enum: APP_FEATURE_COMPOSITIONS,
        example: 'draft',
    })
    composition!: AppFeatureComposition;

    @ApiProperty({
        description:
            'Состояние: ready — все известные требования выполнены; partial — выполнены не все; off — не выполнено ни одного; unknown — по базе не видно.',
        type: String,
        enum: FEATURE_STATUSES,
        example: 'partial',
    })
    status!: FeatureStatus;

    @ApiProperty({
        description:
            'Что нужно: виджеты, затем настройки, затем поля и списки.',
        type: [FeatureRequirementDto],
    })
    requirements!: FeatureRequirementDto[];

    @ApiProperty({
        description: 'Рассылки возможности и число получателей.',
        type: [FeatureRecipientsDto],
    })
    recipients!: FeatureRecipientsDto[];

    @ApiProperty({
        description: 'Установка одной кнопкой — пока заглушка.',
        type: FeatureInstallDto,
    })
    install!: FeatureInstallDto;
}

export class PortalFeaturesDto implements PortalFeatures {
    @ApiProperty({
        description: 'Части приложения и включены ли они порталу.',
        type: [FeaturePartDto],
    })
    parts!: FeaturePartDto[];

    @ApiProperty({
        description: 'Возможности всех частей в порядке показа.',
        type: [FeatureDto],
    })
    features!: FeatureDto[];
}
