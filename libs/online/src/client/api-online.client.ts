import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/**
 * Дольше не ждём: без потолка зависший online-API держал бы каждый запрос
 * портала. Обычный ответ со слепком приходит примерно за секунду.
 */
const REQUEST_TIMEOUT_MS = 30_000;

/** Тело ответа online-API: код результата и данные под именем из запроса. */
type OnlineApiBody = Record<string, unknown> & { resultCode?: number };

/** Итог запроса: `resultCode` 0 — данные получены, 1 — причина в `message`. */
export interface OnlineApiResult {
    resultCode: number;
    message: string;
    data?: unknown;
}

const bigIntToString = (_key: string, value: unknown): unknown =>
    typeof value === 'bigint' ? value.toString() : value;

@Injectable()
export class APIOnlineClient {
    private readonly logger = new Logger(APIOnlineClient.name);
    private readonly baseUrl: string;
    private readonly apiKey: string;

    constructor(
        private readonly httpService: HttpService,
        private readonly configService: ConfigService,
    ) {
        this.logger.log('APIOnlineClient initialized');
        this.baseUrl = this.configService.get('API_ONLINE_URL') as string;
        this.apiKey = this.configService.get('API_ONLINE_KEY') as string;
        this.logger.log(`Base URL: ${this.baseUrl}`);
    }

    async request(
        method: 'get' | 'post' | 'put',
        endpoint: string,
        data: unknown,
        dataName: string,
    ): Promise<OnlineApiResult> {
        const url = `${this.baseUrl}/${endpoint}`;
        try {
            this.logger.log(`Making ${method.toUpperCase()} request to ${url}`);
            this.logger.log(`data: ${JSON.stringify(data)}`);

            const response = await firstValueFrom(
                this.httpService.request<OnlineApiBody>({
                    method,
                    url,
                    data,
                    timeout: REQUEST_TIMEOUT_MS,
                    headers: {
                        'X-Requested-With': 'XMLHttpRequest',
                        'X-API-KEY': this.apiKey,
                    },
                }),
            );
            this.logger.log(`Response status: ${response.status}`);
            return this.unwrap(response.data, dataName);
        } catch (error) {
            const { message, stack } =
                error instanceof Error ? error : new Error(String(error));
            this.logger.error(`Exception caught in API request: ${message}`);
            this.logger.error(`Stack trace: ${stack}`);
            return { resultCode: 1, message };
        }
    }

    /** Данные под нужным именем; без них ответ считается неудачным. */
    private unwrap(body: OnlineApiBody, dataName: string): OnlineApiResult {
        if (body.resultCode === 0 && body[dataName]) {
            this.logger.log(`Successfully retrieved ${dataName}`);
            return { resultCode: 0, message: 'success', data: body[dataName] };
        }
        this.logger.error(`${dataName} was not found in response`);
        this.logger.error(
            `Response data: ${JSON.stringify(body, bigIntToString)}`,
        );
        return { resultCode: 1, message: 'Invalid data', data: body };
    }
}
