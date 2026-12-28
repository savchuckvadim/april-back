import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { getCallContext } from '@lib/core/call-context';
import { CallingEventDto } from '../dto/calling-event.dto';
import { CallEventProcessor } from '../queue/call-event.processor';
import { CallEvent, CallEventStep } from '../types/call-event.type';
import { CallEventUseCase } from '../use-cases/call-event.use-case';
import { callingEventDto, RECEIVED_AT } from './helpers/call-event.fixture';

/** Задание Bull: ход обработки хранит само, до первой записи — ноль. */
const fakeJob = (overrides: Partial<Job<CallingEventDto>> = {}) => {
    let saved: unknown = 0;
    return {
        id: 77,
        timestamp: RECEIVED_AT.getTime(),
        data: callingEventDto(),
        progress: jest.fn((value?: unknown) => {
            if (value === undefined) return saved;
            saved = value;
            return Promise.resolve();
        }),
        ...overrides,
    } as unknown as Job<CallingEventDto>;
};

const setup = (execute: (event: CallEvent) => Promise<void>) =>
    new CallEventProcessor({ execute } as unknown as CallEventUseCase);

describe('очередь отчётов отдела сервиса', () => {
    afterEach(() => jest.restoreAllMocks());

    it('событие получает постоянный ключ, время отчёта и пустой ход', async () => {
        const execute = jest.fn(() => Promise.resolve());
        await setup(execute).handle(fakeJob());
        expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
                key: `${RECEIVED_AT.getTime()}_77`,
                receivedAt: RECEIVED_AT,
                progress: { started: [], done: {} },
            }),
        );
    });

    it('ход обработки сохраняется в задании и виден следующей попытке', async () => {
        const job = fakeJob();
        const progress = { started: [CallEventStep.report], done: {} };
        await setup(event => event.save(progress)).handle(job);

        const next = jest.fn(() => Promise.resolve());
        await setup(next).handle(job);
        expect(next).toHaveBeenCalledWith(
            expect.objectContaining({ progress }),
        );
    });

    it('работа помечена как действие менеджера, с порталом и компанией', async () => {
        const seen = await new Promise(resolve => {
            void setup(() => {
                resolve({ ...getCallContext() });
                return Promise.resolve();
            }).handle(fakeJob());
        });
        expect(seen).toMatchObject({
            managerAction: true,
            domain: 'example.bitrix24.ru',
            entity: { type: 'company', id: '10' },
            actor: { userId: 5 },
        });
    });

    it('попытка не последняя — в Telegram не пишем', () => {
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation();
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        setup(jest.fn()).onFailed(fakeJob(), new Error('сбой'));
        expect(error).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('повторим'));
    });

    it('попытки кончились — одно сообщение: портал, компания, что делать', () => {
        const error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation();
        setup(jest.fn()).onFailed(
            fakeJob({ finishedOn: Date.now() }),
            new Error('портал не отвечает'),
        );
        expect(error).toHaveBeenCalledTimes(1);
        const [text, options] = error.mock.calls[0] as [string, object];
        expect(text).toContain('/crm/company/details/10/');
        expect(text).toContain('Отчёт не записан');
        expect(text).toContain('портал не отвечает');
        expect(options).toEqual({
            telegram: true,
            domain: 'example.bitrix24.ru',
        });
    });
});
