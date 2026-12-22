import { AdminPortalRow } from '../type/admin-portal.type';

/**
 * Поля карточки портала, которые читает фронт админки
 * (usePortal / fetchCurrentPortal → AdminPortalResponseDto).
 */
export const FRONT_PORTAL_FIELDS = [
    'id',
    'domain',
    'key',
    'client_id',
    'C_REST_CLIENT_ID',
    'C_REST_CLIENT_SECRET',
    'C_REST_WEB_HOOK_URL',
    'number',
    'created_at',
    'updated_at',
    'member_id',
    'approval_status',
] as const;

/**
 * Таблицы, которые старая карточка грузила целиком на каждый заход
 * в портал (21.12.2026 — 1,3 ГБ за пять открытий). Трогать их нельзя.
 */
export const HEAVY_PORTAL_TABLES = [
    'transcription',
    'deals',
    'bxDocumentDeal',
    'ai',
    'callings',
    'btx_companies',
    'btx_contacts',
    'btx_deals',
    'btx_leads',
    'btx_rpas',
    'departaments',
    'offerTemplatePortal',
    'offer_zakupki_settings',
    'portal_measure',
    'smarts',
    'timezones',
    'bitrixlists',
    'bitrix_apps',
    'template',
    'agents',
    'bx_rqs',
    'portal_contracts',
    'portal_region',
] as const;

export const portalRow = (
    overrides: Partial<AdminPortalRow> = {},
): AdminPortalRow => ({
    id: 7n,
    domain: 'april.bitrix24.ru',
    key: 'legacy-key',
    client_id: 3n,
    C_REST_CLIENT_ID: 'local.abc',
    C_REST_CLIENT_SECRET: 'secret',
    C_REST_WEB_HOOK_URL: 'https://april.bitrix24.ru/rest/1/hook/',
    number: 12,
    created_at: new Date('2025-01-01T00:00:00.000Z'),
    updated_at: null,
    member_id: 'member-1',
    approval_status: 'approved',
    ...overrides,
});
