import { ApiProperty } from '@nestjs/swagger';
import type { BitrixWebhookOwner } from '../portals/bitrix-webhook.probe';
import {
    WEBHOOK_CHECK_STATUSES,
    WEBHOOK_LEGACY_MATCHES,
    type WebhookCheckStatus,
    type WebhookLegacyMatch,
} from '../admin/webhook-check/portal-webhook-check.constants';
import type { WebhookCheck } from '../admin/webhook-check/portal-webhook-check.service';

export class WebhookOwnerDto implements BitrixWebhookOwner {
    @ApiProperty({
        description: 'ID пользователя Битрикс24, создавшего вебхук.',
        type: Number,
        nullable: true,
        example: 1,
    })
    id!: number | null;

    @ApiProperty({
        description: 'Имя и фамилия пользователя вебхука.',
        type: String,
        example: 'Иван Петров',
    })
    name!: string;

    @ApiProperty({
        description: 'Пользователь вебхука — администратор портала.',
        type: Boolean,
        example: true,
    })
    isAdmin!: boolean;
}

export class WebhookCheckDto implements WebhookCheck {
    @ApiProperty({
        description:
            'Итог: ok — работает (администратор); not_admin — работает, но не администратор; not_set — nestKey пуст; not_webhook — в nestKey не вебхук; rejected — Битрикс24 не принял.',
        enum: WEBHOOK_CHECK_STATUSES,
        example: 'ok',
    })
    status!: WebhookCheckStatus;

    @ApiProperty({
        description: 'Пояснение для админа по-русски.',
        type: String,
        example: 'Вебхук работает, создан администратором портала.',
    })
    message!: string;

    @ApiProperty({
        description: 'Вебхук nestKey со скрытым кодом.',
        type: String,
        nullable: true,
        example: 'rest/1/…f123',
    })
    masked!: string | null;

    @ApiProperty({
        description: 'Чей вебхук — если Битрикс24 его принял.',
        type: WebhookOwnerDto,
        nullable: true,
    })
    owner!: WebhookOwnerDto | null;

    @ApiProperty({
        description:
            'Сравнение с ключом из Laravel: same — совпадает; different — отличается, после выкладки бэкенд пойдёт другим вебхуком; missing — в Laravel ключа нет; unknown — Laravel не ответил.',
        enum: WEBHOOK_LEGACY_MATCHES,
        example: 'same',
    })
    legacy!: WebhookLegacyMatch;
}
