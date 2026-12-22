import {
    ExceptionFilter,
    Catch,
    ArgumentsHost,
    HttpException,
    HttpStatus,
    BadRequestException,
    NotFoundException,
    Logger,
    Optional,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { TelegramService } from '@lib/telegram/telegram.service';
import * as path from 'path';
import { ApiResponse, EResultCode } from '../interfaces/response.interface';
import { UserInputException } from './user-input.exception';

/**
 * Инфраструктурный «шум»: запросы к путям, которых у приложения нет по
 * определению (socket.io-клиенты фронта при не подключённом WsModule,
 * favicon браузера). На такие 404 отвечаем тихо — одна debug-строка,
 * без развёрнутого разбора stack trace и БЕЗ уведомления в Telegram,
 * иначе каждый reconnect клиента спамит лог и чат алертов.
 *
 * /api/metrics — отказ внешним запросам (libs/metrics отвечает 404, причину
 * пишет сам одной строкой не чаще раза в минуту); других маршрутов с этим
 * префиксом на бэке нет.
 */
const QUIET_NOT_FOUND_PREFIXES = ['/socket.io', '/favicon.ico', '/api/metrics'];

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
    private readonly logger = new Logger(GlobalExceptionFilter.name);

    // TelegramService опционален: приложения без Telegram-бота (например,
    // apps/pbx-install) используют тот же фильтр — уведомления просто не шлются.
    constructor(@Optional() private readonly telegram?: TelegramService) {}

    async catch(exception: unknown, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const request = ctx.getRequest<Request>();
        const response = ctx.getResponse<Response>();

        // Тихий 404 для инфраструктурного шума (см. QUIET_NOT_FOUND_PREFIXES).
        if (
            exception instanceof NotFoundException &&
            QUIET_NOT_FOUND_PREFIXES.some(prefix =>
                request.url.toLowerCase().startsWith(prefix),
            )
        ) {
            this.logger.debug(
                `Тихий 404 (инфраструктурный шум): ${request.method} ${request.url}`,
            );
            if (!response.headersSent) {
                response.status(HttpStatus.NOT_FOUND).json({
                    resultCode: EResultCode.ERROR,
                    message: `Cannot ${request.method} ${request.url}`,
                });
            }
            return;
        }

        // if (exception instanceof BadRequestException) {
        //     const errorResponse = exception.getResponse();
        //     const details = typeof errorResponse === 'object'
        //         ? JSON.stringify(errorResponse, null, 2)
        //         : errorResponse;

        //     const message = `❌ Validation error:\n${details}`;
        //     this.logger.error(message);
        //     await this.telegram.sendMessage(message);

        //     return response.status(400).json(errorResponse);
        // }

        const status =
            exception instanceof HttpException
                ? exception.getStatus()
                : HttpStatus.INTERNAL_SERVER_ERROR;

        // For streamed/binary responses (file downloads), headers/body may already be sent.
        // In this case we must not attempt to write a JSON error response.
        if (response.headersSent) {
            this.logger.warn(
                `Headers already sent, skip error response: ${request.method} ${request.url}`,
            );
            return;
        }

        const error =
            exception instanceof Error
                ? exception
                : new Error(JSON.stringify(exception));

        // Ошибка ввода человека: исходный текст и поля места ошибки — клиенту,
        // без тревоги в Telegram (это не сбой, см. UserInputException).
        if (exception instanceof UserInputException) {
            this.logger.warn(
                `Ошибка ввода: ${exception.message} (${request.method} ${request.url})`,
            );
            return response.status(HttpStatus.BAD_REQUEST).json({
                ...exception.details,
                resultCode: EResultCode.ERROR,
                message: exception.message,
            });
        }

        // Обработка валидационных ошибок
        if (
            exception instanceof BadRequestException &&
            typeof exception.getResponse === 'function'
        ) {
            return await this.handleValidationException(
                exception,
                request,
                response,
            );
        }

        // Разбор stack trace
        let file = '';
        let line = '';
        let func = '';
        let code = '';
        try {
            const stackLines = error.stack?.split('\n') || [];
            const target = stackLines.find(
                l => l.includes('/src/') || l.includes('src\\'),
            );
            if (target) {
                const match = target.match(/\((.*):(\d+):(\d+)\)/);
                if (match) {
                    const [, filepath, lineno] = match;
                    file = path.relative(process.cwd(), filepath);
                    line = lineno;
                }
            }

            func = stackLines[1]?.trim()?.split(' ')[1] || 'unknown';
            code = stackLines[1] || '';
        } catch (e) {
            console.warn('Stack trace parse failed', e);
        }

        const ip =
            request.headers['x-forwarded-for'] || request.socket.remoteAddress;
        const userAgent = this.headerToString(request.headers['user-agent']);
        const referer = this.headerToString(request.headers['referer'], 'n/a');
        const ipText = this.headerToString(ip, 'unknown');

        const message = `⚠️ Ошибка: ${error.name}\n\n📄 Файл: ${file}\n🔢 Строка: ${line}\n🔧 Функция: ${func}\n\n💥 Код: ${code}\n\n📬 Сообщение: ${error.message}\n\n📍 URL: ${request.method} ${request.url}\n🧭 User-Agent: ${userAgent}\n🌍 IP: ${ipText}\n🔗 Referer: ${referer}
        `;
        await this.telegram?.sendMessage(message);
        console.log(message);
        const responseBody: ApiResponse<null> = {
            resultCode: EResultCode.ERROR,
            message: error.message,
        };
        response.status(status).json(responseBody);
    }

    private async handleValidationException(
        exception: BadRequestException,
        request: Request,
        response: Response,
    ) {
        if (response.headersSent) {
            this.logger.warn(
                `Headers already sent, skip validation response: ${request.method} ${request.url}`,
            );
            return;
        }

        const res = exception.getResponse();

        // const details = typeof res === 'object'
        //     ? JSON.stringify(res, null, 2)
        //     : res;

        const messageArray = this.getValidationMessages(res);

        const validationMessages = Array.isArray(messageArray)
            ? messageArray.join('\n- ')
            : String(messageArray);

        const fullMessage = `❌ Validation error:\n- ${validationMessages}\n\n📍 URL: ${request.method} ${request.url} `;
        this.logger.warn(fullMessage);
        await this.telegram?.sendMessage(fullMessage);

        return response.status(400).json({
            resultCode: EResultCode.ERROR,
            message: 'Validation failed',
            errors: messageArray,
        });
    }

    private headerToString(
        value: string | string[] | undefined,
        fallback = 'unknown',
    ): string {
        if (typeof value === 'string') return value;
        if (Array.isArray(value)) return value.join(', ');
        return fallback;
    }

    private getValidationMessages(res: unknown): string[] {
        if (typeof res !== 'object' || res === null || !('message' in res)) {
            return [];
        }

        const maybeMessage = (res as { message: unknown }).message;
        if (Array.isArray(maybeMessage)) {
            return maybeMessage.map(item => String(item));
        }
        if (typeof maybeMessage === 'string') {
            return [maybeMessage];
        }
        return [String(maybeMessage)];
    }
}
