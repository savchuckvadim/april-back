import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AdminPortalRow } from '../type/admin-portal.type';

/**
 * Портал в админке: одна строка таблицы `portals`.
 *
 * Связанных коллекций (смарты, договоры, расшифровки, сделки и т.п.) здесь
 * нет и не будет: у каждой своя ручка в админке, а карточка портала
 * открывается на каждой его странице и должна отвечать мгновенно.
 */
export class AdminPortalResponseDto {
    constructor(portal: AdminPortalRow) {
        this.id = Number(portal.id);
        this.domain = portal.domain;
        this.key = portal.key;
        this.client_id = portal.client_id ? Number(portal.client_id) : null;
        this.C_REST_CLIENT_ID = portal.C_REST_CLIENT_ID;
        this.C_REST_CLIENT_SECRET = portal.C_REST_CLIENT_SECRET;
        this.C_REST_WEB_HOOK_URL = portal.C_REST_WEB_HOOK_URL;
        this.number = portal.number;
        this.created_at = portal.created_at;
        this.updated_at = portal.updated_at;
        this.member_id = portal.member_id;
        this.approval_status = portal.approval_status;
    }
    @ApiProperty({
        description: 'Идентификатор портала в базе April.',
        example: 1,
        type: Number,
    })
    id: number;

    @ApiPropertyOptional({
        description: 'Домен портала Битрикс24 без протокола.',
        example: 'example.bitrix24.ru',
        type: String,
    })
    domain?: string | null;

    @ApiPropertyOptional({
        description: 'Ключ портала из таблицы portals (легаси-поле).',
        example: 'key123',
        type: String,
    })
    key?: string | null;

    @ApiPropertyOptional({
        description:
            'Идентификатор организации-клиента, к которой привязан портал; пусто — портал без организации.',
        example: 1,
        type: Number,
    })
    client_id?: number | null;

    @ApiPropertyOptional({
        description:
            'client_id локального приложения Битрикс24 (C_REST_CLIENT_ID).',
        example: 'client_id_123',
        type: String,
    })
    C_REST_CLIENT_ID?: string | null;

    @ApiPropertyOptional({
        description:
            'client_secret локального приложения Битрикс24 (C_REST_CLIENT_SECRET).',
        example: 'client_secret_123',
        type: String,
    })
    C_REST_CLIENT_SECRET?: string | null;

    @ApiPropertyOptional({
        description:
            'Адрес входящего вебхука портала (C_REST_WEB_HOOK_URL); пусто — вебхук не задан.',
        example: 'https://example.bitrix24.ru/rest/1/webhook',
        type: String,
    })
    C_REST_WEB_HOOK_URL?: string | null;

    @ApiPropertyOptional({
        description: 'Номер портала в легаси-приложении (online, Laravel).',
        example: 1,
        type: Number,
    })
    number?: number;

    @ApiPropertyOptional({
        description: 'Когда портал заведён в базе (ISO 8601).',
        example: '2024-01-01T00:00:00.000Z',
        type: String,
    })
    created_at?: Date | null;

    @ApiPropertyOptional({
        description:
            'Когда строка портала менялась в последний раз (ISO 8601).',
        example: '2024-01-01T00:00:00.000Z',
        type: String,
    })
    updated_at?: Date | null;

    @ApiPropertyOptional({
        description:
            'member_id портала Битрикс24 — постоянный идентификатор (не меняется при смене домена); появляется после установки приложения.',
        example: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6',
        type: String,
        nullable: true,
    })
    member_id?: string | null;

    @ApiPropertyOptional({
        description:
            'Допуск портала: pending — ждёт одобрения, approved — допущен, blocked — отключён; пусто — действующий клиент (легаси).',
        example: 'approved',
        type: String,
        nullable: true,
    })
    approval_status?: string | null;
}
