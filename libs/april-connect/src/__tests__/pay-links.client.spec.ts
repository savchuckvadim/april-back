import {
    AprilConnectBadResponseError,
    AprilConnectEmptyRequestError,
} from '../april-connect.errors';
import type { PayLinkBatchRequest } from '../pay.types';
import { PayLinksClient } from '../pay-links.client';
import { payItem, payLink } from './april-connect.fixtures';

/** Сервер-заглушка: на каждый счёт отдаёт ссылку (по умолчанию в обратном порядке). */
function setup(respond?: (body: PayLinkBatchRequest) => unknown) {
    const post = jest.fn((_path: string, body: PayLinkBatchRequest) =>
        Promise.resolve(
            respond
                ? respond(body)
                : {
                      items: body.items
                          .map(item => payLink(item.external_id))
                          .reverse(),
                  },
        ),
    );
    const client = new PayLinksClient({ post } as never);
    return { client, post };
}

describe('PayLinksClient', () => {
    it('одна ссылка: POST /api/pay/links/batch с одним счётом', async () => {
        const { client, post } = setup();

        await expect(client.createPayLink(payItem('inv-1'))).resolves.toEqual(
            payLink('inv-1'),
        );
        expect(post).toHaveBeenCalledWith('/api/pay/links/batch', {
            items: [payItem('inv-1')],
        });
    });

    it('ссылки в порядке счетов, а не в порядке ответа сервера', async () => {
        const { client } = setup();
        const links = await client.createPayLinks([
            payItem('a'),
            payItem('b'),
            payItem('c'),
        ]);
        expect(links.map(link => link.external_id)).toEqual(['a', 'b', 'c']);
    });

    it('больше 50 счетов — частями по 50 одна за другой', async () => {
        const { client, post } = setup();
        const items = Array.from({ length: 120 }, (_, i) =>
            payItem(`inv-${i}`),
        );

        const links = await client.createPayLinks(items);

        expect(post.mock.calls.map(([, body]) => body.items.length)).toEqual([
            50, 50, 20,
        ]);
        expect(links.map(link => link.external_id)).toEqual(
            items.map(item => item.external_id),
        );
    });

    it('пустой список — ошибка без запроса', async () => {
        const { client, post } = setup();
        await expect(client.createPayLinks([])).rejects.toBeInstanceOf(
            AprilConnectEmptyRequestError,
        );
        expect(post).not.toHaveBeenCalled();
    });

    it('сервер не вернул ссылку на один из счетов — ошибка с номером счёта', async () => {
        const { client } = setup(() => ({ items: [payLink('a')] }));
        await expect(
            client.createPayLinks([payItem('a'), payItem('b')]),
        ).rejects.toThrow(
            new AprilConnectBadResponseError('нет ссылки для счёта b'),
        );
    });

    it.each([null, {}, { items: 'x' }])(
        'ответ без списка items (%p) — ошибка контракта',
        async response => {
            const { client } = setup(() => response);
            await expect(
                client.createPayLink(payItem('a')),
            ).rejects.toBeInstanceOf(AprilConnectBadResponseError);
        },
    );
});
