/**
 * Email организации-клиента к одному виду: без пробелов по краям, в нижнем
 * регистре; пусто — null. Email уникален на всю базу, поэтому искать и
 * сохранять его нужно одинаково.
 */
export function normalizeClientEmail(
    email: string | null | undefined,
): string | null {
    return email?.trim().toLowerCase() || null;
}
