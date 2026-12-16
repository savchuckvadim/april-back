import { AprilConnectBadResponseError } from './april-connect.errors';
import type { PayLink, PayLinkBatchResponse } from './pay.types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const filled = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== '';

/**
 * Проверка ответа сервера по контракту: есть items, у каждой ссылки
 * external_id, token, pay_url — непустые строки, status — известный,
 * qr_url — строка или null.
 * @throws AprilConnectBadResponseError с номером записи
 */
export function parsePayLinkBatchResponse(
    response: unknown,
): PayLinkBatchResponse {
    if (!isRecord(response) || !Array.isArray(response.items)) {
        throw new AprilConnectBadResponseError('нет списка items');
    }
    const raw: unknown[] = response.items;
    return { items: raw.map(parseLink) };
}

function parseLink(raw: unknown, index: number): PayLink {
    const bad = (field: string, got?: unknown): never => {
        const shown =
            got === undefined ? '' : `, получено: ${JSON.stringify(got)}`;
        throw new AprilConnectBadResponseError(
            `в записи ${index + 1} поле ${field} отсутствует или неверно${shown}`,
        );
    };
    if (!isRecord(raw)) return bad('(запись)');
    const { external_id, token, pay_url, status, qr_url } = raw;
    if (!filled(external_id)) return bad('external_id');
    if (!filled(token)) return bad('token');
    if (!filled(pay_url)) return bad('pay_url');
    if (status !== 'pending' && status !== 'paid') return bad('status', status);
    if (qr_url !== undefined && qr_url !== null && typeof qr_url !== 'string') {
        return bad('qr_url');
    }
    return { external_id, token, pay_url, qr_url: qr_url ?? null, status };
}
