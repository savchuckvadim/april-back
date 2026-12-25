import { Injectable, NestMiddleware } from '@nestjs/common';
import * as bodyParser from 'body-parser';
import type { NextFunction, Request, Response } from 'express';
import { FIRST_LOAD_TEXT_LIMIT } from './first-load.const';

/**
 * Тело text/plain — только на ручке замера: так шлёт navigator.sendBeacon
 * при закрытии вкладки (application/json на чужой домен он не отправит, а
 * общий разбор приложения знает лишь json и urlencoded). Слишком большое
 * или битое тело — «замера нет», а не ошибка: общий фильтр превратил бы её
 * в 500.
 */
@Injectable()
export class FirstLoadTextBodyMiddleware implements NestMiddleware {
    private readonly parse = bodyParser.text({
        type: 'text/plain',
        limit: FIRST_LOAD_TEXT_LIMIT,
    });

    use(request: Request, response: Response, next: NextFunction): void {
        this.parse(request, response, () => next());
    }
}
