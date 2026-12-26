import { ApiProperty } from '@nestjs/swagger';
import { IsBooleanFlag } from '@lib/core/decorators/dto/boolean-flag.decorator';
import {
    CONNECTION_APPROVALS,
    CONNECTION_FLOW_STATUSES,
    CONNECTION_FLOW_STEPS,
    CONNECTION_ORIGINS,
    type ConnectionApproval,
    type ConnectionClient,
    type ConnectionFlow,
    type ConnectionFlowStatus,
    type ConnectionFlowStep,
    type ConnectionFlowStepCode,
    type ConnectionOrigin,
    type ConnectionPortal,
} from '../admin/connection-flow/connection-flow.constants';

export class ConnectionClientDto implements ConnectionClient {
    @ApiProperty({
        description: 'ID организации-клиента.',
        type: Number,
        example: 6,
    })
    id!: number;

    @ApiProperty({
        description: 'Название организации-клиента.',
        type: String,
        example: 'Альфа-Центр',
    })
    name!: string;
}

/** Общее у карточки портала и строки доски: чей портал и допущен ли. */
export class ConnectionPortalDto implements ConnectionPortal {
    @ApiProperty({ description: 'ID портала.', type: Number, example: 12 })
    portalId!: number;

    @ApiProperty({
        description: 'Домен Битрикс24 портала; null — домен не указан.',
        type: String,
        nullable: true,
        example: 'company.bitrix24.ru',
    })
    domain!: string | null;

    @ApiProperty({
        description:
            'Организация-клиент портала; null — портал не привязан к организации.',
        type: ConnectionClientDto,
        nullable: true,
    })
    client!: ConnectionClientDto | null;

    @ApiProperty({
        description:
            'Откуда портал появился: manual — завёл сотрудник April; self_installed — клиент сам установил приложение April.',
        type: String,
        enum: CONNECTION_ORIGINS,
        example: 'manual',
    })
    origin!: ConnectionOrigin;

    @ApiProperty({
        description:
            'Допуск к сервису: not_required — одобрение не нужно; pending — ждёт решения April; approved — одобрен; blocked — отключён.',
        type: String,
        enum: CONNECTION_APPROVALS,
        example: 'not_required',
    })
    approval!: ConnectionApproval;
}

export class ConnectionFlowStepDto implements ConnectionFlowStep {
    @ApiProperty({
        description:
            'Код шага мастера подключения; шаги идут по порядку: client → owner → webhook → app_keys → install → employees → widgets → entities → auth_mode.',
        type: String,
        enum: CONNECTION_FLOW_STEPS,
        example: 'install',
    })
    code!: ConnectionFlowStepCode;

    @ApiProperty({
        description: 'Название шага по-русски для показа в админке.',
        type: String,
        example: 'Приложение April установлено',
    })
    title!: string;

    @ApiProperty({
        description:
            'Состояние шага: done — сделано; todo — нужно сделать; warn — сделано с оговоркой или что-то сломалось; blocked — пока нельзя, сначала нужен другой шаг или решение April.',
        type: String,
        enum: CONNECTION_FLOW_STATUSES,
        example: 'done',
    })
    status!: ConnectionFlowStatus;

    @ApiProperty({
        description:
            'Одна строка для человека: что сейчас на портале, без внутренних кодов.',
        type: String,
        example:
            'Установлено 12.12.2026 14:30, токен обновлён 15.12.2026 10:05.',
    })
    summary!: string;

    @ApiProperty({
        description:
            'Что сделать, чтобы шаг стал сделанным; у сделанного шага — как его проверить или что менять при необходимости.',
        type: String,
        example:
            'Токен обновляется сам; проверить сейчас — кнопка «Проверить подключение» в этом шаге.',
    })
    hint!: string;

    @ApiProperty({
        description:
            'Ждём клиента, дальше по шагам можно идти: true — только у шага owner, пока владелец не подтвердил почту (status у него при этом warn).',
        type: Boolean,
        example: false,
    })
    waiting!: boolean;
}

export class ConnectionFlowDto
    extends ConnectionPortalDto
    implements ConnectionFlow
{
    @ApiProperty({
        description:
            'Девять шагов подключения портала к April по порядку — от клиента до перевода бэкенда на приложение.',
        type: [ConnectionFlowStepDto],
    })
    steps!: ConnectionFlowStepDto[];
}

export class ConnectionEntitiesMarkDto {
    @ApiProperty({
        description:
            'true — поля, смарт-процессы и справочники April на портале установлены (отметка сотрудника); false — снять отметку.',
        type: Boolean,
        example: true,
    })
    @IsBooleanFlag({ message: 'Укажите, поставить отметку или снять' })
    done!: boolean;
}
