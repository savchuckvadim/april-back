import { ApiProperty } from '@nestjs/swagger';
import {
    CONNECTION_FLOW_STATUSES,
    CONNECTION_FLOW_STEPS,
    type ConnectionFlowStatus,
    type ConnectionFlowStepCode,
} from '../admin/connection-flow/connection-flow.constants';
import type {
    ConnectionBoard,
    ConnectionBoardClient,
    ConnectionBoardNextStep,
    ConnectionBoardPortal,
    ConnectionBoardStep,
} from '../admin/connections/connection-board.view';
import { ConnectionPortalDto } from './cabinet-connection-flow.dto';

export class ConnectionBoardStepDto implements ConnectionBoardStep {
    @ApiProperty({
        description: 'Код шага мастера подключения.',
        type: String,
        enum: CONNECTION_FLOW_STEPS,
        example: 'webhook',
    })
    code!: ConnectionFlowStepCode;

    @ApiProperty({
        description:
            'Состояние шага: done — сделано; todo — нужно сделать; warn — сделано с оговоркой или что-то сломалось; blocked — пока нельзя.',
        type: String,
        enum: CONNECTION_FLOW_STATUSES,
        example: 'todo',
    })
    status!: ConnectionFlowStatus;

    @ApiProperty({
        description:
            'Ждём клиента, дальше по шагам можно идти: true — только у шага owner, пока владелец не подтвердил почту.',
        type: Boolean,
        example: false,
    })
    waiting!: boolean;
}

export class ConnectionBoardNextStepDto implements ConnectionBoardNextStep {
    @ApiProperty({
        description: 'Код шага, с которого продолжить подключение.',
        type: String,
        enum: CONNECTION_FLOW_STEPS,
        example: 'webhook',
    })
    code!: ConnectionFlowStepCode;

    @ApiProperty({
        description: 'Название шага по-русски.',
        type: String,
        example: 'Вебхук портала',
    })
    title!: string;

    @ApiProperty({
        description: 'Что сделать, чтобы шаг стал сделанным.',
        type: String,
        example:
            'Создайте в Битрикс24 входящий вебхук от администратора, вставьте его адрес в этом шаге и нажмите «Проверить вебхук».',
    })
    hint!: string;
}

export class ConnectionBoardPortalDto
    extends ConnectionPortalDto
    implements ConnectionBoardPortal
{
    @ApiProperty({
        description: 'Состояния всех девяти шагов подключения по порядку.',
        type: [ConnectionBoardStepDto],
    })
    steps!: ConnectionBoardStepDto[];

    @ApiProperty({
        description:
            'Сколько обязательных шагов сделано (необязательный шаг «Сотрудники» не считается).',
        type: Number,
        example: 4,
    })
    doneCount!: number;

    @ApiProperty({
        description: 'Сколько обязательных шагов всего.',
        type: Number,
        example: 8,
    })
    totalCount!: number;

    @ApiProperty({
        description:
            'С чего продолжить: первый несделанный обязательный шаг, где не ждём клиента; остались только ждущие — первый из них; null — обязательные шаги сделаны все.',
        type: ConnectionBoardNextStepDto,
        nullable: true,
    })
    nextStep!: ConnectionBoardNextStepDto | null;

    @ApiProperty({
        description:
            'Когда карточку портала меняли последний раз (ISO 8601); null — неизвестно.',
        type: String,
        nullable: true,
        example: '2026-12-25T09:30:00.000Z',
    })
    updatedAt!: string | null;
}

export class ConnectionBoardClientDto implements ConnectionBoardClient {
    @ApiProperty({
        description: 'ID организации-клиента.',
        type: Number,
        example: 6,
    })
    clientId!: number;

    @ApiProperty({
        description: 'Название организации-клиента.',
        type: String,
        example: 'Альфа-Центр',
    })
    name!: string;

    @ApiProperty({
        description: 'Email организации; null — не указан.',
        type: String,
        nullable: true,
        example: 'director@alfacentr.ru',
    })
    email!: string | null;

    @ApiProperty({
        description: 'Когда организацию завели (ISO 8601); null — неизвестно.',
        type: String,
        nullable: true,
        example: '2026-12-25T09:30:00.000Z',
    })
    createdAt!: string | null;
}

export class ConnectionBoardDto implements ConnectionBoard {
    @ApiProperty({
        description:
            'Все порталы: сначала ждущие одобрения, затем те, где сделано меньше шагов, затем по домену.',
        type: [ConnectionBoardPortalDto],
    })
    portals!: ConnectionBoardPortalDto[];

    @ApiProperty({
        description: 'Организации, у которых ещё нет портала; новые сверху.',
        type: [ConnectionBoardClientDto],
    })
    clientsWithoutPortal!: ConnectionBoardClientDto[];
}
