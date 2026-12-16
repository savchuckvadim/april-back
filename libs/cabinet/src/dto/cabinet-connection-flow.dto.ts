import { ApiProperty } from '@nestjs/swagger';
import {
    CONNECTION_FLOW_STATUSES,
    CONNECTION_FLOW_STEPS,
    type ConnectionFlow,
    type ConnectionFlowStatus,
    type ConnectionFlowStep,
    type ConnectionFlowStepCode,
} from '../admin/connection-flow/connection-flow.constants';

export class ConnectionFlowStepDto implements ConnectionFlowStep {
    @ApiProperty({
        description:
            'Код шага мастера подключения; шаги идут по порядку: webhook → app_keys → install → organization → widgets → entities → auth_mode.',
        type: String,
        enum: CONNECTION_FLOW_STEPS,
        example: 'install',
    })
    code!: ConnectionFlowStepCode;

    @ApiProperty({
        description: 'Название шага по-русски для показа в админке.',
        type: String,
        example: 'Приложение April установлено на портале',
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
            'Токен обновляется сам; проверить сейчас — кнопка «Проверить» на странице «Подключение Битрикс24» портала.',
    })
    hint!: string;
}

export class ConnectionFlowDto implements ConnectionFlow {
    @ApiProperty({
        description: 'ID портала, для которого собрана сводка.',
        type: Number,
        example: 12,
    })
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
            'Шаги подключения портала к April по порядку — от вебхука до перевода бэкенда на приложение.',
        type: [ConnectionFlowStepDto],
    })
    steps!: ConnectionFlowStepDto[];
}
