import {
    CallHandler,
    ExecutionContext,
    Injectable,
    Logger,
    NestInterceptor,
} from '@nestjs/common';
import { Response } from 'express';
import { Observable, catchError, tap, throwError } from 'rxjs';
import { OnecRequest } from '../guards/onec-key.guard';
import {
    describeOnecError,
    describeOnecRequest,
    describeOnecResponse,
    onecErrorStatus,
    onecTelegram,
} from '../lib/onec-trace';

/**
 * Каждый запрос 1С к нашим ручкам — одно сообщение в Telegram: что прислали
 * и что ответили (или почему отказали). Ошибки проверки тела сюда тоже
 * попадают: pipes выполняются внутри обработчика. Отказ по ключу и по
 * выключенной настройке пишет сам guard: до перехватчика запрос не доходит.
 */
@Injectable()
export class OnecTraceInterceptor implements NestInterceptor {
    private readonly logger = new Logger('1С: обмен');

    intercept(
        context: ExecutionContext,
        next: CallHandler,
    ): Observable<unknown> {
        const http = context.switchToHttp();
        const request = http.getRequest<OnecRequest>();
        const started = Date.now();
        const domain = request.onecPortal?.domain ?? null;
        const head = `${request.method} ${request.originalUrl ?? request.url}`;
        const sent = describeOnecRequest(
            request.method,
            request.body,
            request.query,
            request.params,
        );

        return next.handle().pipe(
            tap(body => {
                const status = http.getResponse<Response>().statusCode;
                this.logger.log(
                    `${domain ?? '?'}: 1С → ${head} → ${status} за ${Date.now() - started} мс\n` +
                        `запрос: ${sent}\nответ: ${describeOnecResponse(body)}`,
                    onecTelegram(domain),
                );
            }),
            catchError((error: unknown) => {
                this.logger.warn(
                    `${domain ?? '?'}: 1С → ${head} → ${onecErrorStatus(error)} за ${Date.now() - started} мс\n` +
                        `запрос: ${sent}\nотказ: ${describeOnecError(error)}`,
                    onecTelegram(domain),
                );
                return throwError(() => error);
            }),
        );
    }
}
