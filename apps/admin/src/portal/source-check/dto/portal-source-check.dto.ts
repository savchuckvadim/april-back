import { ApiProperty } from '@nestjs/swagger';
import {
    PORTAL_MAP_DIFFERENCE_KINDS,
    PORTAL_SOURCE_VERDICTS,
    PORTAL_WEBHOOK_MATCHES,
    type PortalMapDifference,
    type PortalMapDifferenceKind,
    type PortalSourceCheck,
    type PortalSourceVerdict,
    type PortalWebhookMatch,
} from '../portal-source-check.types';

export class PortalMapDifferenceDto implements PortalMapDifference {
    @ApiProperty({
        description:
            'Вид расхождения: missing_own — код есть в Laravel, в своей сборке его нет (после перехода потеряется); missing_laravel — код есть только в своей сборке; changed — значения разные.',
        enum: PORTAL_MAP_DIFFERENCE_KINDS,
        example: 'changed',
    })
    kind!: PortalMapDifferenceKind;

    @ApiProperty({
        description:
            'Где расхождение: раздел карты, код сущности, код поля или стадии через точку.',
        type: String,
        example: 'deals.sales_base.fields.op_history.bitrixId',
    })
    path!: string;

    @ApiProperty({
        description: 'Значение в слепке Laravel; null — кода там нет.',
        type: String,
        nullable: true,
        example: 'OP_HISTORY',
    })
    laravel!: string | null;

    @ApiProperty({
        description: 'Значение в своей сборке; null — кода там нет.',
        type: String,
        nullable: true,
        example: '1687967605',
    })
    own!: string | null;
}

export class PortalSourceCheckDto implements PortalSourceCheck {
    @ApiProperty({ description: 'ID портала.', type: Number, example: 12 })
    portalId!: number;

    @ApiProperty({
        description: 'Домен портала Битрикс24.',
        type: String,
        example: 'april-dev.bitrix24.ru',
    })
    domain!: string;

    @ApiProperty({
        description:
            'Можно ли переводить портал на свою сборку: ready — карты совпадают и вебхук задан; differs — карты расходятся; no_webhook — в nestKey нет вебхука; laravel_failed — Laravel не отдал слепок; own_failed — своя сборка не получилась.',
        enum: PORTAL_SOURCE_VERDICTS,
        example: 'ready',
    })
    verdict!: PortalSourceVerdict;

    @ApiProperty({
        description: 'Пояснение к итогу по-русски.',
        type: String,
        example:
            'Карты совпадают, вебхук задан — портал можно переводить на свою сборку.',
    })
    message!: string;

    @ApiProperty({
        description:
            'Своя сборка получилась и вебхук в nestKey задан — портал работает без Laravel. Поле не зависит от ответа Laravel, поэтому годится для проверки и после его выключения (verdict тогда laravel_failed).',
        type: Boolean,
        example: true,
    })
    ownReady!: boolean;

    @ApiProperty({
        description:
            'Основной вебхук Laravel против nestKey: same — один и тот же; different — разные; missing_own — nestKey пуст; missing_laravel — в Laravel пусто. null — одну из карт получить не удалось.',
        enum: PORTAL_WEBHOOK_MATCHES,
        nullable: true,
        example: 'same',
    })
    webhook!: PortalWebhookMatch | null;

    @ApiProperty({
        description:
            'Вебхук структуры компании (руководители отделов, команды) против nestKey. different — перед переводом проверить, что у вебхука из nestKey есть право на структуру компании.',
        enum: PORTAL_WEBHOOK_MATCHES,
        nullable: true,
        example: 'same',
    })
    structureWebhook!: PortalWebhookMatch | null;

    @ApiProperty({
        description: 'Сколько номеров сверено.',
        type: Number,
        example: 1840,
    })
    compared!: number;

    @ApiProperty({
        description: 'Сколько расхождений найдено всего.',
        type: Number,
        example: 0,
    })
    differencesTotal!: number;

    @ApiProperty({
        description: 'Расхождения, не больше 200.',
        type: [PortalMapDifferenceDto],
    })
    differences!: PortalMapDifferenceDto[];
}
