import type { PozvonDeal } from '../lib/pozvon-decision';
import type { PozvonNoticeItem, PozvonOwnerLoss } from '../lib/pozvon-notice';
import {
    pozvonOwnerLosses,
    pozvonPushMessage,
    pozvonTimelineLines,
} from '../lib/pozvon-notice';
import type { PozvonTails } from '../lib/pozvon-tails';

/**
 * След прозвона для людей — чистые функции: строки ленты компании,
 * уведомления сотрудникам и текст для них. Главное, что проверяем: в ленту
 * не попадает пустой перезапуск, сотрудник-бот и сделка, которая не ушла,
 * не получают уведомлений, а один человек не получает десяток сообщений
 * за прогон.
 */

const DOMAIN = 'test.bitrix24.ru';
const OWNER = 643;
const BOT = 900;

const tails = (over: Partial<PozvonTails> = {}): PozvonTails => ({
    deals: [],
    tasks: [],
    elements: [],
    ...over,
});

const deal = (dealId: number, responsibleId = OWNER): PozvonDeal => ({
    dealId,
    stageId: 'C97:COLD',
    responsibleId,
});

const notice = (over: Partial<PozvonNoticeItem> = {}): PozvonNoticeItem => ({
    key: 'company:5',
    companyId: 5,
    action: 'send',
    dealId: 10,
    baseDeal: deal(10),
    duplicates: [],
    closed: tails(),
    ...over,
});

const loss = (over: Partial<PozvonOwnerLoss> = {}): PozvonOwnerLoss => ({
    userId: OWNER,
    clients: [{ companyId: 5, dealId: 10 }],
    closed: tails(),
    ...over,
});

const dealLink = (id: number): string =>
    `<a href="https://${DOMAIN}/crm/deal/details/${id}/" target="_blank">#${id}</a>`;

const companyLink = (id: number, text: string): string =>
    `[URL=https://${DOMAIN}/crm/company/details/${id}/]${text}[/URL]`;

const SEND_HEADER = '<b>Прозвон: клиент передан роботу автодозвона</b>';
const RESTART_HEADER = '<b>Прозвон: робот автодозвона перезапущен</b>';

describe('pozvonTimelineLines', () => {
    it('отправка с хвостами: заголовок, сделка, что закрыто и закрытые сделки', () => {
        const lines = pozvonTimelineLines(
            DOMAIN,
            notice({
                closed: tails({
                    deals: [
                        { dealId: 30, categoryId: '5', responsibleId: OWNER },
                    ],
                    tasks: [{ taskId: 1, responsibleId: OWNER }],
                }),
            }),
        );
        expect(lines).toEqual([
            SEND_HEADER,
            `Сделка: ${dealLink(10)}.`,
            'Закрыто: сделок — 1, задач — 1.',
            `Закрытые сделки: ${dealLink(30)}.`,
        ]);
    });

    it('отправка без хвостов — заголовок и сделка', () => {
        expect(pozvonTimelineLines(DOMAIN, notice())).toEqual([
            SEND_HEADER,
            `Сделка: ${dealLink(10)}.`,
        ]);
    });

    it('перезапуск без закрытого — пустой список', () => {
        expect(
            pozvonTimelineLines(DOMAIN, notice({ action: 'restart' })),
        ).toEqual([]);
    });

    it('перезапуск с закрытым дублем — строка про «Дубль»', () => {
        expect(
            pozvonTimelineLines(
                DOMAIN,
                notice({ action: 'restart', duplicates: [deal(11)] }),
            ),
        ).toEqual([
            RESTART_HEADER,
            `Сделка: ${dealLink(10)}.`,
            `Лишние основные — в «Дубль»: ${dealLink(11)}.`,
        ]);
    });

    it('сделка не ушла, но хвосты закрыты — заголовок про прежнюю работу', () => {
        expect(
            pozvonTimelineLines(
                DOMAIN,
                notice({
                    dealId: 0,
                    closed: tails({
                        tasks: [{ taskId: 1, responsibleId: OWNER }],
                    }),
                }),
            ),
        ).toEqual([
            '<b>Прозвон: прежняя работа закрыта, но в прозвон сделка не ушла</b>',
            'Закрыто: задач — 1.',
        ]);
    });

    it('больше десяти закрытых сделок — первые десять ссылками и «и ещё N»', () => {
        const closedDeals = Array.from({ length: 12 }, (_, index) => ({
            dealId: 100 + index,
            categoryId: '5',
            responsibleId: OWNER,
        }));
        const shown = Array.from({ length: 10 }, (_, index) =>
            dealLink(100 + index),
        ).join(', ');
        const lines = pozvonTimelineLines(
            DOMAIN,
            notice({ closed: tails({ deals: closedDeals }) }),
        );
        expect(lines).toContain(`Закрытые сделки: ${shown} и ещё 2.`);
    });
});

describe('pozvonOwnerLosses', () => {
    it('прежний ответственный основной получает итог', () => {
        expect(
            pozvonOwnerLosses(
                [
                    notice({
                        closed: tails({
                            tasks: [{ taskId: 1, responsibleId: OWNER }],
                        }),
                    }),
                ],
                [BOT],
            ),
        ).toEqual([
            {
                userId: OWNER,
                clients: [{ companyId: 5, dealId: 10 }],
                closed: tails({ tasks: [{ taskId: 1, responsibleId: OWNER }] }),
            },
        ]);
    });

    it('бот не задан — ответственный сделки не менялся, «забрали» не пишем', () => {
        const items = [notice({ baseDeal: deal(10, OWNER) })];
        expect(pozvonOwnerLosses(items, [])).toEqual([]);
        expect(pozvonOwnerLosses(items, [BOT])).toHaveLength(1);
    });

    it('бот и сотрудник 0 не получают ничего', () => {
        expect(
            pozvonOwnerLosses(
                [
                    notice({
                        baseDeal: deal(10, BOT),
                        duplicates: [deal(11, 0)],
                    }),
                ],
                [BOT],
            ),
        ).toEqual([]);
    });

    it('один сотрудник с двумя клиентами — одна запись с двумя клиентами', () => {
        const losses = pozvonOwnerLosses(
            [
                notice({ baseDeal: deal(10, OWNER) }),
                notice({
                    key: 'company:6',
                    companyId: 6,
                    dealId: 20,
                    baseDeal: deal(20, OWNER),
                }),
            ],
            [BOT],
        );
        expect(losses).toHaveLength(1);
        expect(losses[0].clients).toEqual([
            { companyId: 5, dealId: 10 },
            { companyId: 6, dealId: 20 },
        ]);
    });

    it('сделка не ушла — никому не пишем', () => {
        expect(
            pozvonOwnerLosses(
                [
                    notice({
                        dealId: 0,
                        baseDeal: deal(10, OWNER),
                        closed: tails({
                            tasks: [{ taskId: 1, responsibleId: OWNER }],
                        }),
                    }),
                ],
                [BOT],
            ),
        ).toEqual([]);
    });

    it('ответственный закрытой задачи, который не вёл основную, тоже получает', () => {
        const losses = pozvonOwnerLosses(
            [
                notice({
                    baseDeal: deal(10, OWNER),
                    closed: tails({
                        tasks: [{ taskId: 7, responsibleId: 700 }],
                    }),
                }),
            ],
            [BOT],
        );
        expect(losses.map(entry => entry.userId)).toEqual([OWNER, 700]);
        expect(losses.find(entry => entry.userId === 700)).toEqual({
            userId: 700,
            clients: [{ companyId: 5, dealId: 10 }],
            closed: tails({ tasks: [{ taskId: 7, responsibleId: 700 }] }),
        });
    });
});

describe('pozvonPushMessage', () => {
    it('один клиент: название ссылкой, итог и «ему звонит робот»', () => {
        expect(
            pozvonPushMessage(DOMAIN, loss(), new Map([[5, 'Ромашка']])),
        ).toBe(
            [
                '[B]Вашего клиента забрал прозвон[/B]',
                `${companyLink(5, 'Ромашка')}.`,
                'Дальше ему звонит робот автодозвона.',
            ].join('\n'),
        );
    });

    it('несколько клиентов — число и «им звонит робот»', () => {
        const message = pozvonPushMessage(
            DOMAIN,
            loss({
                clients: [
                    { companyId: 5, dealId: 10 },
                    { companyId: 6, dealId: 20 },
                ],
            }),
            new Map([
                [5, 'Ромашка'],
                [6, 'Василёк'],
            ]),
        );
        expect(message).toBe(
            [
                '[B]Ваших клиентов забрал прозвон: 2[/B]',
                `${companyLink(5, 'Ромашка')}, ${companyLink(6, 'Василёк')}.`,
                'Дальше им звонит робот автодозвона.',
            ].join('\n'),
        );
    });

    it('квадратные скобки из названия компании убраны', () => {
        const message = pozvonPushMessage(
            DOMAIN,
            loss(),
            new Map([[5, 'ООО [Ромашка]']]),
        );
        expect(message).toContain(companyLink(5, 'ООО Ромашка'));
        expect(message).not.toContain('[Ромашка]');
    });

    it('названия нет — «Компания #77»', () => {
        const message = pozvonPushMessage(
            DOMAIN,
            loss({ clients: [{ companyId: 77, dealId: 10 }] }),
            new Map(),
        );
        expect(message).toContain(companyLink(77, 'Компания #77'));
    });

    it('без закрытой работы строки «Закрыта ваша работа» нет', () => {
        expect(
            pozvonPushMessage(DOMAIN, loss(), new Map([[5, 'Ромашка']])),
        ).not.toContain('Закрыта ваша работа');
    });

    it('с закрытой работой — строка с итогом', () => {
        expect(
            pozvonPushMessage(
                DOMAIN,
                loss({
                    closed: tails({
                        tasks: [{ taskId: 1, responsibleId: OWNER }],
                    }),
                }),
                new Map([[5, 'Ромашка']]),
            ),
        ).toContain('Закрыта ваша работа: задач — 1.');
    });
});
