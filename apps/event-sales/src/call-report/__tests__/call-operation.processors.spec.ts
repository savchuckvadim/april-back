import { Logger } from '@nestjs/common';
import { CallCatchUpProcessor } from '../queue/call-catch-up.processor';
import { CallRetranscribeProcessor } from '../queue/call-retranscribe.processor';

/** Процессоры очереди звонков для операций админки: тонкая обвязка над use-case. */
const OP = '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f';
const makeJob = (data: Record<string, unknown>) => ({ id: OP, data }) as never;

describe('процессоры операций админки', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('CallCatchUpProcessor отдаёт данные задания use-case и возвращает его состояние', async () => {
        const state = { operationId: OP, status: 'done' };
        const useCase = { execute: jest.fn().mockResolvedValue(state) };
        const data = {
            operationId: OP,
            domain: 'gsr.bitrix24.ru',
            mode: 'count',
            dateFrom: '2026-11-02',
            dateTo: '2026-11-27',
        };
        const result = await new CallCatchUpProcessor(useCase as never).handle(
            makeJob(data),
        );
        expect(useCase.execute).toHaveBeenCalledWith(data);
        expect(result).toBe(state);
    });

    it('CallRetranscribeProcessor отдаёт данные задания use-case и возвращает его состояние', async () => {
        const state = { operationId: OP, status: 'done' };
        const useCase = { execute: jest.fn().mockResolvedValue(state) };
        const data = {
            operationId: OP,
            domain: 'gsr.bitrix24.ru',
            transcriptionIds: ['4461'],
        };
        const result = await new CallRetranscribeProcessor(
            useCase as never,
        ).handle(makeJob(data));
        expect(useCase.execute).toHaveBeenCalledWith(data);
        expect(result).toBe(state);
    });
});
