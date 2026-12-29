/**
 * Откуда серверы берут карту портала (наши коды полей, стадий, смартов и
 * списков → номера в Битрикс24) — настройка `portal_source`.
 */
export const PORTAL_SOURCE = {
    /** Слепок старого Laravel (`getportal`), пробелы — из нашей БД. */
    laravel: 'laravel',
    /** Своя сборка из БД (`BackendPortalBuilderService`), без Laravel. */
    own: 'own',
} as const;

export type PortalSource = (typeof PORTAL_SOURCE)[keyof typeof PORTAL_SOURCE];

export const PORTAL_SOURCES = Object.values(PORTAL_SOURCE);

/** Пока порталы не переведены по одному, источник прежний. */
export const PORTAL_SOURCE_DEFAULT: PortalSource = PORTAL_SOURCE.laravel;

export function parsePortalSource(raw: unknown): PortalSource {
    return (
        PORTAL_SOURCES.find(source => source === raw) ?? PORTAL_SOURCE_DEFAULT
    );
}
