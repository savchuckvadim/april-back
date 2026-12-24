import { Logger } from '@nestjs/common';
import { AprilConnectBadResponseError } from './april-connect.errors';
import { PAY_LINK_STATUSES } from './april-connect.constants';
import type {
    PayLink,
    PayLinkBatchResponse,
    PayLinkContractStatus,
} from './pay.types';

const logger = new Logger('PayLinksResponse');

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const filled = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== '';

const isKnownStatus = (value: unknown): value is PayLinkContractStatus =>
    (PAY_LINK_STATUSES as readonly unknown[]).includes(value);

/**
 * Терпимый разбор ответа сервера: внешний сервис может добавить поле или
 * статус, и это не должно ломать выдачу ссылки. Обязательны только
 * external_id и pay_url (непустые строки). token: строка или null; qr_url
 * неверного типа даёт null; неизвестный status даёт 'unknown' (warn один раз
 * на ответ). Запись без external_id или pay_url пропускается с warn, остальные
 * отдаются.
 * @throws AprilConnectBadResponseError нет списка items или в непустом списке
 *   нет ни одной годной записи
 */
export function parsePayLinkBatchResponse(
    response: unknown,
): PayLinkBatchResponse {
    if (!isRecord(response) || !Array.isArray(response.items)) {
        throw new AprilConnectBadResponseError('нет списка items');
    }
    const raw: unknown[] = response.items;
    const items: PayLink[] = [];
    const unknownStatuses = new Set<string>();
    raw.forEach((entry, index) => {
        const link = parseLink(entry, index, unknownStatuses);
        if (link) items.push(link);
    });
    if (raw.length > 0 && items.length === 0) {
        throw new AprilConnectBadResponseError(
            'ни одной годной записи в items (нужны external_id и pay_url)',
        );
    }
    if (unknownStatuses.size > 0) {
        logger.warn(
            `Сервер оплат прислал неизвестный статус ссылки: ${[...unknownStatuses].join(', ')}; отдан как unknown`,
        );
    }
    return { items };
}

function parseLink(
    raw: unknown,
    index: number,
    unknownStatuses: Set<string>,
): PayLink | null {
    const skip = (field: string): null => {
        logger.warn(
            `Запись ${index + 1} пропущена: поле ${field} отсутствует или неверно`,
        );
        return null;
    };
    if (!isRecord(raw)) return skip('(запись)');
    const { external_id, token, pay_url, status, qr_url } = raw;
    if (!filled(external_id)) return skip('external_id');
    if (!filled(pay_url)) return skip('pay_url');
    let linkStatus: PayLink['status'];
    if (isKnownStatus(status)) {
        linkStatus = status;
    } else {
        linkStatus = 'unknown';
        unknownStatuses.add(
            typeof status === 'string' ? status.slice(0, 40) : typeof status,
        );
    }
    return {
        external_id,
        token: filled(token) ? token : null,
        pay_url,
        qr_url: filled(qr_url) ? qr_url : null,
        status: linkStatus,
    };
}
