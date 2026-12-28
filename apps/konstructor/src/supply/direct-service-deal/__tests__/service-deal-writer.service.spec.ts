jest.mock('@lib/shared', () => ({
    ...jest.requireActual<Record<string, unknown>>('@lib/shared'),
    delay: jest.fn().mockResolvedValue(undefined),
}));

import { BadGatewayException, ConflictException, Logger } from '@nestjs/common';
import { ServiceDealFinderService } from '../services/service-deal-finder.service';
import {
    LOST_ANSWER_DELAYS_MS,
    ServiceDealWriterService,
} from '../services/service-deal-writer.service';
import {
    makeBitrix,
    makeContext,
    makeDto,
    makePortalModel,
    OPERATION_ID,
    SERVICE_DEAL_ID,
    sourceDeal,
} from './handover.fixtures';

const bitrixError = (status: number, error: string) =>
    Object.assign(new Error(`HTTP ${status}`), {
        response: { status, data: { error, error_description: 'причина' } },
    });

const ORIGIN = {
    ORIGINATOR_ID: 'april-konstructor-handover',
    ORIGIN_ID: OPERATION_ID,
};

const NOTHING = { result: [] };

/** Поиск по метке операции и поиск открытых сделок клиента: метод один. */
const stubSearch = (deal: ReturnType<typeof makeBitrix>['deal']) => {
    const byOperation = jest.fn().mockResolvedValue(NOTHING);
    const openDeals = jest.fn().mockResolvedValue(NOTHING);
    deal.getList.mockImplementation((filter: object): unknown =>
        'ORIGIN_ID' in filter ? byOperation() : openDeals(),
    );
    return { byOperation, openDeals };
};

describe('ServiceDealWriterService', () => {
    const writer = new ServiceDealWriterService(new ServiceDealFinderService());

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    describe('новая сделка', () => {
        it('создаётся с контактами и меткой операции, без автоповтора', async () => {
            const { bitrix, deal } = makeBitrix();

            const target = await writer.write(makeContext({ bitrix }));

            expect(target).toEqual({
                dealId: SERVICE_DEAL_ID,
                action: 'created',
                isNew: true,
            });
            expect(deal.set).toHaveBeenCalledWith(
                expect.objectContaining({
                    ...ORIGIN,
                    CATEGORY_ID: '5',
                    CONTACT_IDS: ['11', '12'],
                }),
                undefined,
                { retries: 0 },
            );
        });

        it('повтор запроса находит сделку по метке: пишет в неё текущие поля, второй не создаёт', async () => {
            const { bitrix, deal } = makeBitrix();
            deal.getList.mockResolvedValue({
                result: [{ ID: '321', ORIGIN_ID: OPERATION_ID }],
            });

            const target = await writer.write(
                makeContext({ bitrix, dto: makeDto({ managerOsId: 78 }) }),
            );

            expect(target).toEqual({
                dealId: 321,
                action: 'created',
                isNew: false,
            });
            expect(deal.getList).toHaveBeenCalledWith(
                ORIGIN,
                expect.any(Array),
                { ID: 'DESC' },
            );
            expect(deal.set).not.toHaveBeenCalled();
            const [dealId, values] = deal.update.mock.calls[0] as [
                number,
                Record<string, unknown>,
            ];
            expect(dealId).toBe(321);
            expect(values.ASSIGNED_BY_ID).toBe('78');
            expect(values).not.toHaveProperty('CONTACT_IDS');
        });

        it('метка в найденной сделке другая: она чужая, создаётся своя', async () => {
            const { bitrix, deal } = makeBitrix();
            stubSearch(deal).byOperation.mockResolvedValue({
                result: [{ ID: '999', ORIGIN_ID: null }],
            });

            const target = await writer.write(makeContext({ bitrix }));

            expect(target.dealId).toBe(SERVICE_DEAL_ID);
            expect(deal.set).toHaveBeenCalledTimes(1);
        });

        it('Битрикс не отвечает на проверку метки: сделка не создаётся', async () => {
            const { bitrix, deal } = makeBitrix();
            deal.getList.mockRejectedValue(new Error('timeout'));

            await expect(writer.write(makeContext({ bitrix }))).rejects.toThrow(
                'timeout',
            );
            expect(deal.set).not.toHaveBeenCalled();
        });

        it('ответ на создание потерялся: сделка находится по метке', async () => {
            const { bitrix, deal } = makeBitrix();
            deal.set.mockRejectedValue(new Error('timeout of 30000ms'));
            stubSearch(deal)
                .byOperation.mockResolvedValueOnce(NOTHING)
                .mockResolvedValueOnce(NOTHING)
                .mockResolvedValueOnce({
                    result: [{ ID: '322', ORIGIN_ID: OPERATION_ID }],
                });

            const target = await writer.write(makeContext({ bitrix }));

            expect(target.dealId).toBe(322);
            expect(deal.set).toHaveBeenCalledTimes(1);
        });

        it('сделка так и не нашлась: понятная ошибка, создание одно', async () => {
            const { bitrix, deal } = makeBitrix();
            const { byOperation } = stubSearch(deal);
            deal.set.mockRejectedValue(bitrixError(502, 'BAD_GATEWAY'));

            await expect(writer.write(makeContext({ bitrix }))).rejects.toThrow(
                /нажмите «Передать» ещё раз/,
            );
            expect(deal.set).toHaveBeenCalledTimes(1);
            // проверка до создания и по одной после каждой паузы
            expect(byOperation).toHaveBeenCalledTimes(
                1 + LOST_ANSWER_DELAYS_MS.length,
            );
        });

        it.each([
            ['ошибка в полях', 400, 'ERROR_CORE'],
            ['лимит запросов', 503, 'QUERY_LIMIT_EXCEEDED'],
        ])(
            'отказ Битрикса (%s): сразу причина, без поиска',
            async (...args) => {
                const [, status, code] = args;
                const { bitrix, deal } = makeBitrix();
                const { byOperation } = stubSearch(deal);
                deal.set.mockRejectedValue(bitrixError(status, code));

                await expect(
                    writer.write(makeContext({ bitrix })),
                ).rejects.toThrow(
                    `Битрикс не создал сервисную сделку: ${code}: причина`,
                );
                expect(byOperation).toHaveBeenCalledTimes(1);
            },
        );

        describe('сервисная сделка появилась, пока окно было открыто', () => {
            const createWith = (knownServiceDealId: number | null) => {
                const { bitrix, deal } = makeBitrix();
                const { openDeals } = stubSearch(deal);
                openDeals.mockResolvedValue({ result: [{ ID: '300' }] });
                const result = writer.write(
                    makeContext({
                        bitrix,
                        dto: makeDto({ knownServiceDealId }),
                    }),
                );
                return { deal, result };
            };

            it.each([
                ['в окне сделки не было', null],
                ['в окне была другая', 250],
            ])(
                '%s: отказ с её номером, вторая не создаётся',
                async (...args) => {
                    const { deal, result } = createWith(args[1]);

                    await expect(result).rejects.toBeInstanceOf(
                        ConflictException,
                    );
                    await expect(result).rejects.toThrow(/уже есть .* № 300/);
                    expect(deal.set).not.toHaveBeenCalled();
                },
            );

            it('менеджер её видел и выбрал новую: сделка создаётся', async () => {
                const { deal, result } = createWith(300);

                expect(await result).toMatchObject({ isNew: true });
                expect(deal.set).toHaveBeenCalledTimes(1);
            });

            it('Битрикс на поиск не ответил: сделка не создаётся', async () => {
                const { bitrix, deal } = makeBitrix();
                stubSearch(deal).openDeals.mockRejectedValue(
                    new Error('timeout'),
                );

                const result = writer.write(makeContext({ bitrix }));

                await expect(result).rejects.toBeInstanceOf(
                    BadGatewayException,
                );
                await expect(result).rejects.toThrow(
                    /timeout.*Нажмите «Передать» ещё раз/,
                );
                expect(deal.set).not.toHaveBeenCalled();
            });
        });

        it('сервисной воронки на портале нет: отказ до записи', async () => {
            const { bitrix, deal } = makeBitrix();

            await expect(
                writer.write(
                    makeContext({
                        bitrix,
                        portalModel: makePortalModel({ withService: false }),
                    }),
                ),
            ).rejects.toThrow(/нет сервисной воронки/);
            expect(deal.set).not.toHaveBeenCalled();
        });
    });

    describe('обновление выбранной сделки', () => {
        const serviceDeal = (over: Record<string, unknown> = {}) =>
            sourceDeal({ ID: 300, CATEGORY_ID: '5', CLOSED: 'N', ...over });

        const update = (over: Record<string, unknown> | null) => {
            const { bitrix, deal } = makeBitrix();
            deal.get.mockResolvedValue({
                result: over ? serviceDeal(over) : undefined,
            });
            const result = writer.write(
                makeContext({
                    bitrix,
                    dto: makeDto({ mode: 'update', targetDealId: 300 }),
                }),
            );
            return { deal, result };
        };

        it('поля переписываются, контакты и метка операции не трогаются', async () => {
            const { deal, result } = update({});

            expect(await result).toEqual({
                dealId: 300,
                action: 'updated',
                isNew: false,
            });
            expect(deal.set).not.toHaveBeenCalled();
            const [dealId, values] = deal.update.mock.calls[0] as [
                number,
                Record<string, unknown>,
            ];
            expect(dealId).toBe(300);
            expect(values.ASSIGNED_BY_ID).toBe('77');
            expect(values).not.toHaveProperty('CONTACT_IDS');
            expect(values).not.toHaveProperty('ORIGIN_ID');
        });

        it.each([
            ['сделки уже нет', null, /нет в сервисной воронке/],
            [
                'сделка из другой воронки',
                { CATEGORY_ID: '0' },
                /нет в сервисной воронке/,
            ],
            ['другая компания', { COMPANY_ID: '556' }, /другой компании/],
            ['сделка закрыта', { CLOSED: 'Y' }, /уже закрыта/],
        ])('%s: отказ, запись не идёт', async (_label, over, message) => {
            const { deal, result } = update(over);

            await expect(result).rejects.toThrow(message);
            expect(deal.update).not.toHaveBeenCalled();
        });

        it('Битрикс отказал в записи: причина в ответе', async () => {
            const { deal, result } = update({});
            deal.update.mockRejectedValue(bitrixError(400, 'ERROR_CORE'));

            await expect(result).rejects.toThrow(
                'Битрикс не записал сервисную сделку № 300: ERROR_CORE: причина',
            );
        });

        it.each([
            [
                'сделку уже удалили',
                new Error('Not found'),
                /Сделки 300 нет в сервисной воронке/,
            ],
            [
                'Битрикс не ответил',
                new Error('timeout'),
                /№ 300 не прочитана: timeout.*ещё раз/,
            ],
        ])('%s: причина понятна, записи нет', async (_label, error, text) => {
            const { bitrix, deal } = makeBitrix();
            deal.get.mockRejectedValue(error);

            await expect(
                writer.write(
                    makeContext({
                        bitrix,
                        dto: makeDto({ mode: 'update', targetDealId: 300 }),
                    }),
                ),
            ).rejects.toThrow(text);
            expect(deal.update).not.toHaveBeenCalled();
        });

        it('сделка для обновления не выбрана: отказ', async () => {
            const { bitrix, deal } = makeBitrix();

            await expect(
                writer.write(
                    makeContext({
                        bitrix,
                        dto: makeDto({ mode: 'update' }),
                    }),
                ),
            ).rejects.toThrow(/Не выбрана сервисная сделка/);
            expect(deal.set).not.toHaveBeenCalled();
        });
    });
});
