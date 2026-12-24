/** Адреса и ограничения API DaData (suggestions API 4_1). */
import {
    DADATA_API_KEY_KEY,
    DADATA_SECRET_KEY_KEY,
} from '@lib/vendor-settings';

export const DADATA_BASE_URL =
    'https://suggestions.dadata.ru/suggestions/api/4_1/rs';

/** Методы API, которыми пользуется клиент. */
export const DADATA_ENDPOINTS = {
    findParty: 'findById/party',
    findBank: 'findById/bank',
    suggestParty: 'suggest/party',
} as const;
export type DadataEndpoint =
    (typeof DADATA_ENDPOINTS)[keyof typeof DADATA_ENDPOINTS];

/**
 * Ключи настроек вендора (админка → настройки, либо env с тем же именем).
 * Значения живут в @lib/vendor-settings: единственный источник правды.
 */
export const DADATA_CREDENTIAL_KEYS = {
    apiKey: DADATA_API_KEY_KEY,
    secretKey: DADATA_SECRET_KEY_KEY,
} as const;

/** Тип организации в DaData: юрлицо или индивидуальный предприниматель. */
export const DADATA_ORG_TYPES = {
    legal: 'LEGAL',
    individual: 'INDIVIDUAL',
} as const;
export type DadataOrgType =
    (typeof DADATA_ORG_TYPES)[keyof typeof DADATA_ORG_TYPES];

/** Головная организация или филиал. */
export const DADATA_BRANCH_TYPES = {
    main: 'MAIN',
    branch: 'BRANCH',
} as const;
export type DadataBranchType =
    (typeof DADATA_BRANCH_TYPES)[keyof typeof DADATA_BRANCH_TYPES];

/** Статус организации в ЕГРЮЛ/ЕГРИП. */
export const DADATA_ORG_STATUSES = {
    active: 'ACTIVE',
    liquidating: 'LIQUIDATING',
    liquidated: 'LIQUIDATED',
    bankrupt: 'BANKRUPT',
    reorganizing: 'REORGANIZING',
} as const;
export type DadataOrgStatus =
    (typeof DADATA_ORG_STATUSES)[keyof typeof DADATA_ORG_STATUSES];

/** Статус банка в справочнике ЦБ. */
export const DADATA_BANK_STATUSES = {
    active: 'ACTIVE',
    liquidating: 'LIQUIDATING',
    liquidated: 'LIQUIDATED',
} as const;
export type DadataBankStatus =
    (typeof DADATA_BANK_STATUSES)[keyof typeof DADATA_BANK_STATUSES];

/** Таймаут одной попытки запроса к DaData, мс. */
export const DADATA_REQUEST_TIMEOUT_MS = 4_000;

/** Повторы: всего 3 попытки, общий бюджет на запрос ~11 с. */
export const DADATA_RETRY_POLICY = {
    maxAttempts: 3,
    backoffMs: [300, 900],
    retryAfterCapMs: 2_000,
    attemptTimeoutMs: DADATA_REQUEST_TIMEOUT_MS,
    budgetMs: 11_000,
    minAttemptMs: 1_000,
} as const;

/** Сколько результатов просим по умолчанию (у DaData — 10, максимум 300). */
export const DADATA_DEFAULT_COUNT = 10;
export const DADATA_MAX_COUNT = 300;

/** Допустимая длина идентификаторов. */
export const INN_LENGTHS = [10, 12] as const;
export const OGRN_LENGTHS = [13, 15] as const;
export const BIC_LENGTH = 9;
export const KPP_LENGTH = 9;
