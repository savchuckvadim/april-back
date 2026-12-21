import { Logger } from '@nestjs/common';
import {
    AprilConnectBadResponseError,
    AprilConnectEmptyRequestError,
    AprilConnectInvalidItemError,
} from '../april-connect.errors';
import { PAY_SITE_KEYS } from '../april-connect.constants';
import * as contractCheck from '../pay.contract-check';
import * as publicApi from '../index';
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

    describe('ответ не по контракту', () => {
        const good = payLink('a');
        let warn: jest.SpyInstance;
        beforeEach(() => {
            warn = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => undefined);
        });
        afterEach(() => warn.mockRestore());

        it.each([
            ['запись не объект', [null]],
            ['нет pay_url', [{ ...good, pay_url: '' }]],
            ['pay_url не строка', [{ ...good, pay_url: 5 }]],
            ['пустой external_id', [{ ...good, external_id: ' ' }]],
        ])(
            '%s: единственная запись негодна — AprilConnectBadResponseError',
            async (_name, items) => {
                const { client } = setup(() => ({ items }));
                await expect(
                    client.createPayLink(payItem('a')),
                ).rejects.toBeInstanceOf(AprilConnectBadResponseError);
            },
        );

        it('нет token — ссылка отдаётся с token null', async () => {
            const { client } = setup(() => ({
                items: [{ ...good, token: undefined }],
            }));
            await expect(
                client.createPayLink(payItem('a')),
            ).resolves.toMatchObject({ token: null, pay_url: good.pay_url });
        });

        it.each([
            ['cancelled', 'cancelled'],
            ['PAID', 'PAID'],
            ['нет status', undefined],
        ])(
            'неизвестный status (%s) — unknown и один warn на ответ',
            async (_name, status) => {
                const { client } = setup(() => ({
                    items: [
                        { ...good, status },
                        { ...payLink('b'), status: 'refunded' },
                    ],
                }));
                const links = await client.createPayLinks([
                    payItem('a'),
                    payItem('b'),
                ]);
                expect(links.map(link => link.status)).toEqual([
                    'unknown',
                    'unknown',
                ]);
                expect(warn).toHaveBeenCalledTimes(1);
            },
        );

        it('известный статус не даёт warn', async () => {
            const { client } = setup(() => ({
                items: [{ ...good, status: 'paid' }],
            }));
            await client.createPayLink(payItem('a'));
            expect(warn).not.toHaveBeenCalled();
        });

        it('qr_url неверного типа — null', async () => {
            const { client } = setup(() => ({
                items: [{ ...good, qr_url: 7 }],
            }));
            await expect(
                client.createPayLink(payItem('a')),
            ).resolves.toMatchObject({ qr_url: null });
        });

        it('битая запись среди годных пропускается с warn, остальные отдаются', async () => {
            const { client } = setup(() => ({
                items: [
                    { ...payLink('a'), pay_url: '' },
                    null,
                    payLink('b'),
                    { unknown_field: 1, ...payLink('c') },
                ],
            }));
            const links = await client.createPayLinks([
                payItem('b'),
                payItem('c'),
            ]);
            expect(links.map(link => link.external_id)).toEqual(['b', 'c']);
            expect(warn).toHaveBeenCalledTimes(2);
            expect((warn.mock.calls as unknown[][])[0][0]).toContain(
                'Запись 1',
            );
            expect((warn.mock.calls as unknown[][])[1][0]).toContain(
                'Запись 2',
            );
        });

        it('битая запись нужного счёта — нет ссылки на счёт, ошибка контракта', async () => {
            const { client } = setup(() => ({
                items: [{ ...payLink('a'), pay_url: '' }, payLink('b')],
            }));
            await expect(
                client.createPayLinks([payItem('a'), payItem('b')]),
            ).rejects.toThrow('нет ссылки для счёта a');
        });

        it('пустой список items — не ошибка разбора, нет ссылки на счёт', async () => {
            const { client } = setup(() => ({ items: [] }));
            await expect(client.createPayLink(payItem('a'))).rejects.toThrow(
                'нет ссылки для счёта a',
            );
        });

        it('qr_url строкой и без поля — принимается', async () => {
            const { client } = setup(() => ({
                items: [
                    { ...good, qr_url: 'https://x/qr.png', status: 'paid' },
                ],
            }));
            await expect(
                client.createPayLink(payItem('a')),
            ).resolves.toMatchObject({
                qr_url: 'https://x/qr.png',
                status: 'paid',
            });
            const withoutQr: Record<string, unknown> = { ...good };
            delete withoutQr.qr_url;
            const second = setup(() => ({ items: [withoutQr] }));
            await expect(
                second.client.createPayLink(payItem('a')),
            ).resolves.toMatchObject({ qr_url: null });
        });
    });

    describe('проверки до запроса', () => {
        const bad = (patch: Record<string, unknown>) => ({
            ...payItem('x'),
            ...patch,
        });
        it.each([
            ['amount', { amount: 0 }],
            ['amount', { amount: -1 }],
            ['amount', { amount: 10_000_000.01 }],
            ['amount', { amount: NaN }],
            ['amount', { amount: '100' }],
            ['external_id', { external_id: '' }],
            ['external_id', { external_id: 'e'.repeat(129) }],
            ['invoice_number', { invoice_number: '' }],
            ['invoice_number', { invoice_number: 'n'.repeat(65) }],
            ['description', { description: '' }],
            ['description', { description: 'd'.repeat(256) }],
            ['deal_id', { deal_id: 'd'.repeat(65) }],
            ['deal_id', { deal_id: 5 }],
            ['customer_email', { customer_email: 'не-почта' }],
            ['customer_email', { customer_email: 'a@b' }],
            ['customer_email', { customer_email: 'a b@c.ru' }],
            ['site_key', { site_key: 'moscow' }],
        ])('поле %s: %j — ошибка без сетевого вызова', async (field, patch) => {
            const { client, post } = setup();
            const error = await client
                .createPayLinks([payItem('ok'), bad(patch) as never])
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(AprilConnectInvalidItemError);
            expect((error as AprilConnectInvalidItemError).field).toBe(field);
            expect((error as AprilConnectInvalidItemError).index).toBe(1);
            expect(post).not.toHaveBeenCalled();
        });

        it('границы допустимы: 10 000 000, 128/64/255 знаков, deal_id null', async () => {
            const { client } = setup();
            const edge = {
                ...payItem('e'.repeat(128)),
                invoice_number: 'n'.repeat(64),
                description: 'd'.repeat(255),
                amount: 10_000_000,
                deal_id: null,
            };
            await expect(client.createPayLink(edge)).resolves.toBeDefined();
            const withoutDeal = payItem('nodeal');
            delete withoutDeal.deal_id;
            await expect(
                client.createPayLink(withoutDeal),
            ).resolves.toBeDefined();
        });

        it.each(PAY_SITE_KEYS)('организация %s принимается', async siteKey => {
            const { client } = setup();
            await expect(
                client.createPayLink({
                    ...payItem('org'),
                    site_key: siteKey,
                }),
            ).resolves.toBeDefined();
        });

        it('нижняя граница суммы 0.01 допустима, deal_id пустая строка допустим', async () => {
            const { client } = setup();
            await expect(
                client.createPayLink({ ...payItem('min'), amount: 0.01 }),
            ).resolves.toBeDefined();
            await expect(
                client.createPayLink({ ...payItem('empty-deal'), deal_id: '' }),
            ).resolves.toBeDefined();
        });

        it('e-mail с пробелами по краям проходит и уходит обрезанным', async () => {
            const { client, post } = setup();
            await client.createPayLink({
                ...payItem('sp'),
                customer_email: '  buh@x.ru \n',
            });
            const body = (
                post.mock.calls[0] as unknown[]
            )[1] as PayLinkBatchRequest;
            expect(body.items[0].customer_email).toBe('buh@x.ru');
        });

        it.each([
            'a..b@x.ru',
            '.a@x.ru',
            'a.@x.ru',
            'a@-x.ru',
            'a@x-.ru',
            'a@b,c.ru',
            'a,b@x.ru',
            '   ',
        ])('e-mail «%s» отклоняется', async email => {
            const { client, post } = setup();
            await expect(
                client.createPayLink({
                    ...payItem('m'),
                    customer_email: email,
                }),
            ).rejects.toMatchObject({ field: 'customer_email' });
            expect(post).not.toHaveBeenCalled();
        });

        it.each([
            'buh@x.ru',
            'a.b-c_d+tag@sub.client-company.ru',
            'ив@почта.рф',
        ])('e-mail «%s» принимается', async email => {
            const { client } = setup();
            await expect(
                client.createPayLink({
                    ...payItem('m'),
                    customer_email: email,
                }),
            ).resolves.toBeDefined();
        });

        it('дубли external_id в списке — ошибка с номером счёта, запроса нет', async () => {
            const { client, post } = setup();
            const error = await client
                .createPayLinks([payItem('a'), payItem('b'), payItem('a')])
                .catch((e: unknown) => e);
            expect(error).toBeInstanceOf(AprilConnectInvalidItemError);
            expect(error).toMatchObject({
                index: 2,
                field: 'external_id',
                externalId: 'a',
            });
            expect((error as Error).message).toContain('Счёт №3 (a)');
            expect(post).not.toHaveBeenCalled();
        });

        it('плохой счёт в хвосте списка из 120 не даёт отправить и первые части', async () => {
            const { client, post } = setup();
            const items = Array.from({ length: 120 }, (_, i) =>
                payItem(`i-${i}`),
            );
            items.push(bad({ amount: 0 }) as never);
            await expect(client.createPayLinks(items)).rejects.toBeInstanceOf(
                AprilConnectInvalidItemError,
            );
            expect(post).not.toHaveBeenCalled();
        });
    });

    it('служебные проверки контракта не входят в публичный API', () => {
        const names = Object.keys(publicApi);
        expect(names).not.toContain('PAY_SITE_KEYS_MATCH_CONTRACT');
        expect(names).not.toContain('PAY_LINK_STATUSES_MATCH_CONTRACT');
        expect(contractCheck.PAY_SITE_KEYS_MATCH_CONTRACT).toBe(true);
        expect(contractCheck.PAY_LINK_STATUSES_MATCH_CONTRACT).toBe(true);
    });
});
