import { Injectable } from '@nestjs/common';
import {
    APRIL_CONNECT_PAY_BATCH_MAX,
    APRIL_CONNECT_PAY_ENDPOINTS,
} from './april-connect.constants';
import {
    AprilConnectBadResponseError,
    AprilConnectEmptyRequestError,
} from './april-connect.errors';
import { AprilConnectHttpTransport } from './april-connect-http.transport';
import type {
    PayLink,
    PayLinkBatchRequest,
    PayLinkBatchResponse,
    PayLinkRequestItem,
} from './pay.types';
import { parsePayLinkBatchResponse } from './pay-links.response';
import { prepareItems } from './pay-links.validation';

/**
 * Платёжные ссылки СБП на сервере оплат: по счёту — постоянная ссылка для
 * клиента. Повтор с тем же external_id возвращает ту же ссылку, дубля не будет,
 * поэтому сорвавшийся вызов можно просто повторить.
 */
@Injectable()
export class PayLinksClient {
    constructor(private readonly transport: AprilConnectHttpTransport) {}

    /** Ссылка на оплату одного счёта. */
    async createPayLink(item: PayLinkRequestItem): Promise<PayLink> {
        const [link] = await this.createPayLinks([item]);
        return link;
    }

    /**
     * Ссылки на оплату счетов, в порядке счетов. Больше 50 — уходит частями
     * по 50 (предел сервера), одна за другой.
     * @throws AprilConnectEmptyRequestError пустой список
     * @throws AprilConnectInvalidItemError счёт не прошёл проверку (до запроса;
     *   проверяется весь список, ничего не уходит, пока все счета не годны)
     */
    async createPayLinks(
        items: readonly PayLinkRequestItem[],
    ): Promise<PayLink[]> {
        if (items.length === 0) throw new AprilConnectEmptyRequestError();
        const prepared = prepareItems(items);
        const links: PayLink[] = [];
        for (const chunk of chunks(prepared, APRIL_CONNECT_PAY_BATCH_MAX)) {
            links.push(...(await this.sendBatch(chunk)));
        }
        return links;
    }

    private async sendBatch(items: PayLinkRequestItem[]): Promise<PayLink[]> {
        const body: PayLinkBatchRequest = { items };
        const response = await this.transport.post(
            APRIL_CONNECT_PAY_ENDPOINTS.linksBatch,
            body,
        );
        return orderByRequest(items, parsePayLinkBatchResponse(response));
    }
}

/** Ответ раскладывается по external_id: не полагаемся на порядок сервера. */
function orderByRequest(
    items: readonly PayLinkRequestItem[],
    response: PayLinkBatchResponse,
): PayLink[] {
    const byExternalId = new Map(
        response.items.map(link => [link.external_id, link]),
    );
    return items.map(item => {
        const link = byExternalId.get(item.external_id);
        if (!link) {
            throw new AprilConnectBadResponseError(
                `нет ссылки для счёта ${item.external_id}`,
            );
        }
        return link;
    });
}

function chunks<T>(items: readonly T[], size: number): T[][] {
    const result: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        result.push(items.slice(i, i + size));
    }
    return result;
}
