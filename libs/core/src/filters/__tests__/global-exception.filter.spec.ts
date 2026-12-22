import {
    ArgumentsHost,
    BadRequestException,
    NotFoundException,
} from '@nestjs/common';
import type { TelegramService } from '@lib/telegram/telegram.service';
import { EResultCode } from '../../interfaces/response.interface';
import { GlobalExceptionFilter } from '../global-exception.filter';
import { UserInputException } from '../user-input.exception';

/**
 * Ошибка ввода человека (битый JSON настройки в админке) — не сбой: клиент
 * получает исходный текст и код места ошибки, тревога в Telegram не уходит.
 * Обычные 400 валидации DTO ведут себя как раньше.
 */
const makeHost = () => {
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const response = { headersSent: false, status };
    const request = {
        method: 'POST',
        url: '/api/admin/portal/7/app-settings/event-sales',
        headers: {},
        socket: { remoteAddress: '127.0.0.1' },
    };
    const host = {
        switchToHttp: () => ({
            getRequest: () => request,
            getResponse: () => response,
        }),
    } as unknown as ArgumentsHost;
    return { host, status, json };
};

const makeFilter = () => {
    const sendMessage = jest.fn(() => Promise.resolve());
    const filter = new GlobalExceptionFilter({
        sendMessage,
    } as unknown as TelegramService);
    return { filter, sendMessage };
};

describe('GlobalExceptionFilter: ошибка ввода (UserInputException)', () => {
    it('отдаёт исходный текст и поля места ошибки, без тревоги в Telegram', async () => {
        const { filter, sendMessage } = makeFilter();
        const { host, status, json } = makeHost();

        await filter.catch(
            new UserInputException(
                'Настройка (event_tags): JSON не разбирается',
                {
                    setting: 'event_tags',
                },
            ),
            host,
        );

        expect(status).toHaveBeenCalledWith(400);
        expect(json).toHaveBeenCalledWith({
            setting: 'event_tags',
            resultCode: EResultCode.ERROR,
            message: 'Настройка (event_tags): JSON не разбирается',
        });
        expect(sendMessage).not.toHaveBeenCalled();
    });

    it('поля details не перекрывают resultCode и message', async () => {
        const { filter } = makeFilter();
        const { host, json } = makeHost();

        await filter.catch(
            new UserInputException('текст', {
                message: 'чужое',
                resultCode: 'x',
            }),
            host,
        );

        expect(json).toHaveBeenCalledWith({
            resultCode: EResultCode.ERROR,
            message: 'текст',
        });
    });
});

describe('GlobalExceptionFilter: обычная 400 валидации — как раньше', () => {
    it('Validation failed + errors, тревога уходит', async () => {
        const { filter, sendMessage } = makeFilter();
        const { host, status, json } = makeHost();

        await filter.catch(
            new BadRequestException(['values must be an object']),
            host,
        );

        expect(status).toHaveBeenCalledWith(400);
        expect(json).toHaveBeenCalledWith({
            resultCode: EResultCode.ERROR,
            message: 'Validation failed',
            errors: ['values must be an object'],
        });
        expect(sendMessage).toHaveBeenCalledTimes(1);
    });
});

describe('GlobalExceptionFilter: 404 отказа /api/metrics — тихий', () => {
    it('тот же ответ, без тревоги в Telegram и без разбора stack trace', async () => {
        const { filter, sendMessage } = makeFilter();
        const { host, status, json } = makeHost();
        const log = jest.spyOn(console, 'log').mockImplementation();
        const request = host
            .switchToHttp()
            .getRequest<{ url: string; method: string }>();
        request.url = '/api/metrics';
        request.method = 'GET';

        await filter.catch(
            new NotFoundException('Cannot GET /api/metrics'),
            host,
        );

        expect(status).toHaveBeenCalledWith(404);
        expect(json).toHaveBeenCalledWith({
            resultCode: EResultCode.ERROR,
            message: 'Cannot GET /api/metrics',
        });
        expect(sendMessage).not.toHaveBeenCalled();
        expect(log).not.toHaveBeenCalled();
        log.mockRestore();
    });
});

describe('GlobalExceptionFilter: регистр пути /API/METRICS', () => {
    it('тоже тихий 404 (Express не различает регистр маршрутов)', async () => {
        const { filter } = makeFilter();
        const { host, status } = makeHost();
        const log = jest.spyOn(console, 'log').mockImplementation();
        const request = host
            .switchToHttp()
            .getRequest<{ url: string; method: string }>();
        request.url = '/API/METRICS';
        request.method = 'GET';

        await filter.catch(
            new NotFoundException('Cannot GET /API/METRICS'),
            host,
        );

        expect(status).toHaveBeenCalledWith(404);
        expect(log).not.toHaveBeenCalled();
        log.mockRestore();
    });
});
