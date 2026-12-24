import { Inject, Injectable, Optional } from '@nestjs/common';
import { GOOGLE_SHEETS_MIN_INTERVAL_MS } from '../constants/google-sheets.const';
import {
    DEFAULT_GOOGLE_ENV,
    GOOGLE_ENV,
    type GoogleEnv,
} from '../lib/google-env';

/**
 * Не чаще одного запроса в секунду на таблицу (совет Google при 503):
 * простой ограничитель в памяти процесса — запросы к одной таблице встают
 * в цепочку, каждый ждёт секунду после предыдущего. Таблицы друг друга
 * не ждут. Межпроцессного ограничения нет: воркер записи — один на
 * инстанс, а проверка доступа из админки — одиночные запросы.
 */
@Injectable()
export class GoogleSheetsRateLimiter {
    private readonly env: GoogleEnv;
    private readonly nextAt = new Map<string, number>();
    private readonly tails = new Map<string, Promise<void>>();

    constructor(@Optional() @Inject(GOOGLE_ENV) env?: GoogleEnv) {
        this.env = env ?? DEFAULT_GOOGLE_ENV;
    }

    /** Дождаться своей очереди к таблице `spreadsheetId`. */
    async wait(spreadsheetId: string): Promise<void> {
        const previous = this.tails.get(spreadsheetId) ?? Promise.resolve();
        const turn = previous.then(async () => {
            const delay =
                (this.nextAt.get(spreadsheetId) ?? 0) - this.env.now();
            if (delay > 0) await this.env.sleep(delay);
            this.nextAt.set(
                spreadsheetId,
                this.env.now() + GOOGLE_SHEETS_MIN_INTERVAL_MS,
            );
        });
        this.tails.set(
            spreadsheetId,
            turn.catch(() => undefined),
        );
        await turn;
    }
}
