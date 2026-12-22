import type { Prisma } from 'generated/prisma';

/**
 * Колонки портала для карточки админки (GET admin/portals/:id).
 *
 * Только строка `portals` — ровно то, что уходит в AdminPortalResponseDto.
 * Связанные таблицы (расшифровки, сделки, звонки, btx_* и т.п.) сюда
 * не входят: раньше карточка тянула их целиком на каждый заход в портал,
 * и пять открытий страницы съели 1,3 ГБ памяти приложения (21.12.2026).
 * У каждой коллекции своя ручка в админке. Ключи интеграций (nest*Key,
 * llmKey, onecKey) тоже не читаются — карточке они не нужны.
 */
export const ADMIN_PORTAL_ROW_SELECT = {
    id: true,
    domain: true,
    key: true,
    client_id: true,
    C_REST_CLIENT_ID: true,
    C_REST_CLIENT_SECRET: true,
    C_REST_WEB_HOOK_URL: true,
    number: true,
    created_at: true,
    updated_at: true,
    member_id: true,
    approval_status: true,
} as const satisfies Prisma.PortalSelect;

/** Строка портала в объёме карточки админки. */
export type AdminPortalRow = Prisma.PortalGetPayload<{
    select: typeof ADMIN_PORTAL_ROW_SELECT;
}>;
