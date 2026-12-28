import { BitrixService } from '@lib/bitrix';
import { getCallContext, runAsInteractive } from '@lib/core/call-context';
import { DealWriteRejectedException } from '../lib/deal-write-rejected.exception';
import {
    DEAL_WRITE_OPERATION,
    DealSendWriterService,
} from '../services/deal-send-writer.service';
import { DealSendJobDto } from '../dto/deal-send-job.dto';
import { bitrixError, lostAnswer } from './deal-send.fixtures';

const makeBitrix = () => {
    const bitrix = {
        deal: { update: jest.fn().mockResolvedValue({ result: true }) },
        item: { update: jest.fn().mockResolvedValue({ result: true }) },
        productRow: { set: jest.fn().mockResolvedValue({ result: true }) },
    };
    return {
        bitrix,
        writer: new DealSendWriterService(bitrix as unknown as BitrixService),
    };
};

const job = (overrides: Partial<DealSendJobDto> = {}): DealSendJobDto => ({
    domain: 'gsr.bitrix24.ru',
    dealId: 217301,
    fields: { UF_CRM_1: 'Гарант-Офис', COMPANY_ID: '117699' },
    productRows: [{ productName: 'Гарант-Офис', price: 7000, quantity: 12 }],
    ...overrides,
});

describe('DealSendWriterService', () => {
    it('пишет поля и строки, возвращает их число', async () => {
        const { bitrix, writer } = makeBitrix();

        await expect(writer.write(job())).resolves.toEqual({
            fields: 2,
            rows: 1,
        });
        expect(bitrix.deal.update).toHaveBeenCalledWith(217301, {
            UF_CRM_1: 'Гарант-Офис',
            COMPANY_ID: '117699',
        });
        expect(bitrix.productRow.set).toHaveBeenCalledWith(
            expect.objectContaining({ ownerId: 217301, ownerType: 'D' }),
        );
    });

    // Легаси писал строки отдельно от полей; раньше сбой deal.update отменял
    // и строки — вероятная причина «товары то пишутся, то нет».
    it('сбой полей не отменяет запись строк, но задание падает для повтора', async () => {
        const { bitrix, writer } = makeBitrix();
        bitrix.deal.update.mockRejectedValueOnce(new Error('QUERY_LIMIT'));

        await expect(writer.write(job())).rejects.toThrow(
            /сделка 217301: поля — QUERY_LIMIT/,
        );
        expect(bitrix.productRow.set).toHaveBeenCalledTimes(1);
    });

    it('сбой строк тоже роняет задание с понятной причиной', async () => {
        const { bitrix, writer } = makeBitrix();
        bitrix.productRow.set.mockRejectedValueOnce({
            response: { data: { error: 'ACCESS_DENIED' } },
        });

        await expect(writer.write(job())).rejects.toThrow(
            /строки — .*ACCESS_DENIED/,
        );
        expect(bitrix.deal.update).toHaveBeenCalledTimes(1);
    });

    // повтор ядра через 30 с лёг бы поверх сохранения, которое прошло за это время
    it('ядро Битрикса запись не повторяет: это делает задание', async () => {
        const { bitrix, writer } = makeBitrix();
        const contexts: ReturnType<typeof getCallContext>[] = [];
        const remember = () => {
            contexts.push(getCallContext());
            return Promise.resolve({ result: true });
        };
        bitrix.deal.update.mockImplementation(remember);
        bitrix.productRow.set.mockImplementation(remember);

        await runAsInteractive('konstructor-deal-send', () =>
            writer.write(job()),
        );

        const context = {
            callClass: 'interactive',
            source: 'konstructor-deal-send',
            operation: DEAL_WRITE_OPERATION,
            requestRetries: 0,
        };
        expect(contexts).toEqual([context, context]);
    });

    describe('Битрикс отверг запись', () => {
        it('все упавшие шаги отвергнуты — долго повторять нечего', async () => {
            const { bitrix, writer } = makeBitrix();
            bitrix.deal.update.mockRejectedValue(
                bitrixError(400, 'ERROR_CORE'),
            );

            const error: unknown = await writer
                .write(job())
                .catch((cause: unknown) => cause);

            expect(error).toBeInstanceOf(DealWriteRejectedException);
            expect((error as Error).message).toContain('ERROR_CORE');
        });

        it('второй шаг упал без ответа — сбой временный, задание повторит', async () => {
            const { bitrix, writer } = makeBitrix();
            bitrix.deal.update.mockRejectedValue(
                bitrixError(400, 'ERROR_CORE'),
            );
            bitrix.productRow.set.mockRejectedValue(lostAnswer());

            const error: unknown = await writer
                .write(job())
                .catch((cause: unknown) => cause);

            expect(error).toBeInstanceOf(Error);
            expect(error).not.toBeInstanceOf(DealWriteRejectedException);
        });
    });

    it('строки не переданы — их не трогаем', async () => {
        const { bitrix, writer } = makeBitrix();

        await expect(
            writer.write(job({ productRows: undefined })),
        ).resolves.toEqual({ fields: 2, rows: null });
        expect(bitrix.productRow.set).not.toHaveBeenCalled();
    });

    it('полей нет — deal.update не зовём', async () => {
        const { bitrix, writer } = makeBitrix();

        await writer.write(job({ fields: {} }));

        expect(bitrix.deal.update).not.toHaveBeenCalled();
        expect(bitrix.productRow.set).toHaveBeenCalledTimes(1);
    });

    it('смарт: поля через crm.item.update, строки с ownerType смарта', async () => {
        const { bitrix, writer } = makeBitrix();

        await writer.write(
            job({
                target: {
                    kind: 'smart',
                    entityTypeId: 1036,
                    smartId: 77,
                    ownerType: 'T40c',
                },
            }),
        );

        expect(bitrix.deal.update).not.toHaveBeenCalled();
        expect(bitrix.item.update).toHaveBeenCalledWith(
            77,
            1036,
            expect.any(Object),
        );
        expect(bitrix.productRow.set).toHaveBeenCalledWith(
            expect.objectContaining({ ownerId: 77, ownerType: 'T40c' }),
        );
    });
});
