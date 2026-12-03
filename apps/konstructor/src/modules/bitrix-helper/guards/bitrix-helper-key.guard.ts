import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
    Logger,
} from '@nestjs/common';
import { Request } from 'express';
import {
    APRIL_INTERNAL_KEY_HEADER,
    checkInternalKey,
    describeInternalKeyAccess,
    INTERNAL_KEY_REPORT_MARKER,
    InternalKeyAccessReporter,
    readInternalApiKey,
} from '@lib/core/internal-key';
import {
    BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE,
    BITRIX_HELPER_KEY_REJECT_MARKER,
} from './bitrix-helper-key.const';

type WarnLogger = Pick<Logger, 'warn'>;

/**
 * Строку журнала собирает общий `InternalKeyAccessReporter` (маршрут, IP,
 * домен из тела, user-agent, причина, счётчик пропущенных; без ключа и без
 * тела), но начинает её меткой режима report — «пропущен». Здесь запрос
 * отклонён, поэтому метка меняется на свою.
 */
export const markRejected = (line: string): string =>
    line.startsWith(INTERNAL_KEY_REPORT_MARKER)
        ? BITRIX_HELPER_KEY_REJECT_MARKER +
          line.slice(INTERNAL_KEY_REPORT_MARKER.length)
        : `${BITRIX_HELPER_KEY_REJECT_MARKER}: ${line}`;

const rejectedLog = (logger: WarnLogger): WarnLogger => ({
    warn: (line: string) => logger.warn(markRejected(line)),
});

/**
 * Строгий служебный ключ для `helper/bitrix/method`: заголовок
 * `x-april-internal-key` сверяется с `APRIL_INTERNAL_API_KEY` общими функциями
 * `@lib/core/internal-key` (сравнение без утечки по времени).
 *
 * В отличие от общего `InternalKeyGuard` режим `APRIL_INTERNAL_GUARD_MODE` не
 * читается: ручка выполняет любой метод Битрикса на любом портале, и открыть её
 * режимом off или report нельзя. Ключ на сервере не задан — 403 всем.
 *
 * Отказ пишется в журнал не чаще строки в минуту на маршрут, ответ 403 — один
 * текст на все причины. Ключ читается из окружения на каждый запрос;
 * зависимостей в конструкторе нет.
 */
@Injectable()
export class BitrixHelperKeyGuard implements CanActivate {
    private readonly reporter = new InternalKeyAccessReporter(
        rejectedLog(new Logger(BitrixHelperKeyGuard.name)),
    );

    canActivate(context: ExecutionContext): boolean {
        const request = context.switchToHttp().getRequest<Request>();
        const reason = checkInternalKey(
            request.headers[APRIL_INTERNAL_KEY_HEADER],
            readInternalApiKey(),
        );
        if (reason === null) return true;

        this.reporter.report(describeInternalKeyAccess(request, reason));
        throw new ForbiddenException(BITRIX_HELPER_KEY_FORBIDDEN_MESSAGE);
    }
}
