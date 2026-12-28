import axios, { AxiosError, AxiosInstance, AxiosResponse } from 'axios';
import { Logger } from '@nestjs/common';
import { TelegramService } from '@lib/telegram/telegram.service';
import {
    benignBitrixErrorMarker,
    requestedEntityId,
} from './bitrix-benign-error.util';
import { BxAuthType } from './bx-auth-type.enum';
import { Semaphore } from './semaphor';
import { delay } from '@/shared/lib';
import { BitrixRateLimiterService } from '../rate-limit/bitrix-rate-limiter.service';
import type { BitrixRateLimitOverrides } from '../rate-limit/bitrix-rate-limiter.config';
import {
    BITRIX_CALL_CLASS,
    BitrixCallContext,
    getBitrixCallContext,
    goesAheadOfBackground,
} from '../context/bitrix-call-context';
import {
    BITRIX_REQUEST_RESULT,
    BitrixRequestResult,
    observeBitrixRequest,
} from '../metrics/bitrix-metrics';
import {
    BITRIX_HTTPS_AGENT,
    BITRIX_HTTP_AGENT,
    bitrixRequestProfileOf,
    BitrixRequestProfile,
    SLOW_BITRIX_REQUEST_MS,
    backgroundPauseMs,
} from './bitrix-request-profile';
import { noteBitrixCallMethod } from './bitrix-error-method.util';
import { redactBitrixPayload } from './bitrix-log-redact.util';
import {
    BITRIX_DISK_SAVE_FAILED,
    isBitrixTimeout,
    readBitrixMaxOperating,
    readBitrixTime,
} from './bitrix-response.util';
import {
    attemptAlertNote,
    BITRIX_RETRY_KIND,
    BitrixAttempt,
    bitrixRetryKind,
} from './bitrix-retry.util';
import { BitrixFailureReporter } from '../failure/bitrix-failure.reporter';
import { markBitrixFailureReported } from '../failure/bitrix-failure-record.util';
import type {
    BitrixLanePass,
    BitrixPortalLaneService,
} from '../lane/bitrix-portal-lane.service';
import { usesBitrixPortalLane } from '../lane/bitrix-portal-lane.config';
import {
    BitrixOperationLimitAttempt,
    BitrixOperationLimitPolicy,
} from '../operation-limit/bitrix-operation-limit.policy';

export { TRANSIENT_BITRIX_STATUSES } from './bitrix-retry.util';

/**
 * Число повторов из контекста работы: только целое неотрицательное (0 —
 * одна попытка). NaN, отрицательное, дробное и бесконечность — как не
 * задано: повторы класса вызова, без риска бесконечного цикла.
 */
export const contextRetries = (
    value: number | undefined,
): number | undefined =>
    value !== undefined && Number.isSafeInteger(value) && value >= 0
        ? value
        : undefined;

export class BitrixCore {
    public readonly logger = new Logger(BitrixCore.name);
    protected readonly axiosInstance: AxiosInstance;
    /** Подпись тревог («Где», «Команды») и журнал окончательных сбоев. */
    protected readonly failures = new BitrixFailureReporter(this);
    /** Лимит времени метода (OPERATION_TIME_LIMIT) — см. core/operation-limit. */
    protected readonly operationLimit = new BitrixOperationLimitPolicy(this);

    public domain = '';
    public apiKey = '';
    public token: string | null;
    public authType: BxAuthType;
    public semaphore: Semaphore;

    constructor(
        public readonly telegramBot: TelegramService,
        authType: BxAuthType,
        domain: string,
        token: string | null,
        apiKey: string = '',
        private readonly rateLimiter: BitrixRateLimiterService,
        // Лимит портала из его настроек (тариф, доля фона, ожидание).
        private readonly rateLimit?: BitrixRateLimitOverrides,
        // Место фона портала: тяжёлый фон по одному, человек — сразу.
        private readonly lane?: BitrixPortalLaneService,
    ) {
        this.semaphore = new Semaphore(10);
        this.domain = domain;
        this.authType = authType;
        this.token = token;
        this.apiKey = apiKey;
        // Агенты общие на процесс (пул соединений), таймаут задаётся на
        // каждый запрос по классу вызова — см. bitrix-request-profile.
        this.axiosInstance = axios.create({
            httpAgent: BITRIX_HTTP_AGENT,
            httpsAgent: BITRIX_HTTPS_AGENT,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    protected getUrl(method: string): string {
        return this.authType === BxAuthType.TOKEN && this.token
            ? `https://${this.domain}/rest/${method}`
            : `https://${this.domain}/${this.apiKey}/${method}`;
    }

    protected async sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Логировать ли тело ответа/запроса Bitrix при ошибке.
     * Включено по умолчанию; выключается переменной окружения
     * BITRIX_LOG_ERROR_PAYLOAD=false (или 0/off/no).
     */
    protected isErrorPayloadLogEnabled(): boolean {
        const flag = process.env.BITRIX_LOG_ERROR_PAYLOAD?.toLowerCase().trim();
        return !(
            flag === 'false' ||
            flag === '0' ||
            flag === 'off' ||
            flag === 'no'
        );
    }

    /**
     * Безопасно сериализует тело ответа/запроса Bitrix для логов
     * (обрезает длинные значения, не падает на циклических ссылках).
     */
    protected stringifyResponse(value: unknown): string {
        try {
            const text =
                typeof value === 'string' ? value : JSON.stringify(value);
            const MAX = 1000;
            return text && text.length > MAX
                ? `${text.slice(0, MAX)}…(truncated)`
                : (text ?? 'undefined');
        } catch {
            return '[unserializable]';
        }
    }

    /**
     * Одно обращение в Битрикс с повторами.
     *
     * Сроки и число повторов зависят от класса вызова (менеджер или фон —
     * см. bitrix-call-context и bitrix-request-profile); `retries` задаёт
     * число повторов явно, если вызывающему нужно своё. Таймаут попытки
     * работа может задать сама (`requestTimeoutMs` контекста) — так очередь
     * отчёта «Звонков» ждёт пачку записи дольше, чем открытие карточки; число
     * повторов — тоже (`requestRetries` контекста; явный `retries` главнее):
     * необязательное чтение не держит отчёт повторами. Обязательное чтение,
     * наоборот, просит больше повторов после 5xx (`transientPausesMs`).
     *
     * Каждая попытка заново проходит ограничитель, место фона портала (если
     * оно включено, см. core/lane) и семафор. Слот семафора и место фона
     * освобождаются ДО паузы перед повтором: раньше повтор вызывался
     * рекурсивно изнутри catch и держал 2–3 слота сразу, а десять
     * одновременных повторов на одном экземпляре блокировали друг друга.
     *
     * Лимит времени метода (OPERATION_TIME_LIMIT, в том числе у всех команд
     * пачки) — свой вид сбоя, см. core/operation-limit. Фон ждёт сброса окна
     * на всех порталах, один раз на вызов; от места фона зависит только
     * отказ пачки, которую ждать нельзя.
     */
    public async request<T = any>(
        method: string,
        data: unknown,
        retries?: number,
    ): Promise<AxiosResponse<T>> {
        const url = this.getUrl(method);
        const context = getBitrixCallContext();
        const profile = bitrixRequestProfileOf(context);
        const timeoutMs = context.requestTimeoutMs ?? profile.timeoutMs;
        /** Явное число повторов (аргумент или контекст) сильнее профиля. */
        const explicitRetries =
            retries ?? contextRetries(context.requestRetries) ?? null;
        let retriesLeft = explicitRetries ?? profile.retries;
        let totalAttempts = retriesLeft + 1;
        let attempt = 0;
        /** Пауза до сброса лимита времени метода — одна на вызов. */
        let waitedForReset = false;
        const limitAttempt = (): BitrixOperationLimitAttempt => ({
            context,
            retriesLeft,
            waitedForReset,
            // Пачку, которую ждать нельзя, отказываем только на портале с
            // местом фона; без настройки — ответ как есть (задача 13).
            refuseBlockedBatch: this.rateLimit?.backgroundLaneEnabled === true,
        });

        for (;;) {
            attempt += 1;
            await this.rateLimiter.acquire(
                this.domain,
                context,
                this.rateLimit,
            );
            // Место фона — ПОСЛЕ слота ограничителя (фон ждёт слот до 10
            // минут и не должен всё это время держать портал). Выключено на
            // портале или метод лёгкий — шага нет вовсе, как раньше.
            const lanePass: BitrixLanePass | null =
                this.lane && usesBitrixPortalLane(method, this.rateLimit)
                    ? await this.lane.enter({
                          domain: this.domain,
                          context,
                          timeoutMs,
                      })
                    : null;
            await this.semaphore.acquire();

            const startedAt = Date.now();
            let failure: unknown;
            let response: AxiosResponse<T> | null = null;
            try {
                response = await this.axiosInstance.post<T>(url, data, {
                    timeout: timeoutMs,
                });
                this.observe(
                    method,
                    context,
                    BITRIX_REQUEST_RESULT.ok,
                    startedAt,
                    response.data,
                );
            } catch (error) {
                failure = error;
            } finally {
                this.semaphore.release();
                // Как слот семафора: до паузы фона и до паузы перед повтором.
                if (lanePass) await lanePass.release();
            }

            if (response) {
                this.operationLimit.noteResponse(method, data, response.data);
                // Все команды пачки отказаны по лимиту времени метода: фон
                // ждёт сброса окна и повторяет пачку целиком; нельзя ждать —
                // на портале с местом фона отказ вместо тихого пустого
                // ответа, без настройки — ответ как есть.
                const blocked = this.operationLimit.blockedBatch(
                    method,
                    data,
                    response.data,
                    limitAttempt(),
                );
                if (blocked) {
                    if (blocked.pauseMs === null) {
                        noteBitrixCallMethod(blocked.error, method);
                        throw blocked.error;
                    }
                    // Тревога на каждую попытку с пометкой «повтор», как у
                    // одиночного вызова (решение владельца 10.11.2026): без
                    // неё пачка, ожившая после паузы, прошла бы бесследно.
                    this.reportError(blocked.error, method, data, {
                        attempt,
                        total: totalAttempts,
                        retryInMs: blocked.pauseMs,
                        retryable: true,
                    });
                    retriesLeft -= 1;
                    waitedForReset = true;
                    await delay(blocked.pauseMs);
                    continue;
                }
                // Слот семафора уже свободен: пауза тяжёлого фона не держит
                // остальные запросы этого экземпляра.
                if (context.callClass === BITRIX_CALL_CLASS.background) {
                    // operating нужен только работе, которую ждёт человек или
                    // начал менеджер: остальной фон паузу берёт по processing.
                    const awaitedByPerson = goesAheadOfBackground(context);
                    const cooldown = backgroundPauseMs({
                        processingSec: readBitrixTime(
                            response.data,
                            'processing',
                        ),
                        operatingSec: awaitedByPerson
                            ? readBitrixMaxOperating(response.data)
                            : null,
                        awaitedByPerson,
                    });
                    if (cooldown) await delay(cooldown);
                }
                return response;
            }

            this.observe(
                method,
                context,
                isBitrixTimeout(failure)
                    ? BITRIX_REQUEST_RESULT.timeout
                    : BITRIX_REQUEST_RESULT.error,
                startedAt,
            );
            // Лимит времени метода: своя ошибка с текстом для людей и своя
            // пауза — до сброса окна (только фону) или без повтора.
            const busy = this.operationLimit.onFailure(
                method,
                failure,
                limitAttempt(),
            );
            if (busy) failure = busy.error;
            /*
             * Сбой 5xx («Internal server error» облака) живёт всплесками по
             * несколько минут, поэтому попыток у него БОЛЬШЕ, чем у прочих
             * повторяемых сбоев, — но узнаём мы об этом только здесь, после
             * первой неудачи. Поднимаем бюджет попыток один раз, и только
             * если число повторов не задано явно вызовом или контекстом.
             */
            if (
                explicitRetries === null &&
                profile.transientRetries !== undefined &&
                bitrixRetryKind(failure) === BITRIX_RETRY_KIND.transient
            ) {
                const transientTotal = Math.max(
                    profile.transientRetries,
                    totalAttempts,
                );
                retriesLeft += transientTotal - totalAttempts;
                totalAttempts = transientTotal;
            }
            const pauseMs = busy
                ? busy.pauseMs
                : this.resolveRetryPause(
                      failure,
                      method,
                      retriesLeft,
                      profile,
                      attempt,
                  );
            // Тревога — на каждую попытку, с пометкой «будет повтор» или
            // «попытки исчерпаны» (решение владельца 10.11.2026). Лимит
            // времени с первой попытки без повтора (человек, ждать нельзя) —
            // без пометки: повтора и не обещали. После обещанного повтора
            // (пауза до сброса или иной) — «попытки исчерпаны»: в тревоге
            // тело ответа Битрикса, и без пометки не видно, что запрос так
            // и не выполнен.
            this.reportError(failure, method, data, {
                attempt,
                total: totalAttempts,
                retryInMs: pauseMs,
                retryable: busy
                    ? pauseMs !== null || attempt > 1
                    : bitrixRetryKind(failure) !== null,
            });
            if (pauseMs === null) {
                // код выше узнаёт по метке, что ошибка из вызова Битрикса и
                // какого именно метода (сам axios метод в ошибке не хранит)
                noteBitrixCallMethod(failure, method);
                throw failure;
            }

            retriesLeft -= 1;
            if (busy) waitedForReset = true;
            await delay(pauseMs);
        }
    }

    /**
     * Пауза перед повтором или null, если повторять нельзя.
     *
     * Повторяем: таймаут, обрыв соединения из пула (socket hang up),
     * превышение лимита запросов и серверные 5xx облака — пока остались
     * попытки. Остальные ошибки отдаём вызывающему сразу.
     */
    protected resolveRetryPause(
        error: unknown,
        method: string,
        retriesLeft: number,
        profile: BitrixRequestProfile,
        attempt = 1,
    ): number | null {
        if (retriesLeft <= 0) return null;

        switch (bitrixRetryKind(error)) {
            case BITRIX_RETRY_KIND.timeout:
                this.logger.warn(
                    `Timeout on ${method}, retrying in ` +
                        `${profile.timeoutPauseMs / 1000}s...`,
                );
                return profile.timeoutPauseMs;
            case BITRIX_RETRY_KIND.connectionReset:
                this.logger.warn(
                    `Connection reset on ${method} (socket hang up), retrying in ` +
                        `${profile.connectionResetPauseMs / 1000}s...`,
                );
                return profile.connectionResetPauseMs;
            case BITRIX_RETRY_KIND.queryLimit:
                this.logger.warn(
                    `Bitrix query limit exceeded for ${method}, waiting ` +
                        `${profile.queryLimitPauseMs / 1000}s...`,
                );
                return profile.queryLimitPauseMs;
            case BITRIX_RETRY_KIND.transient: {
                // Паузы растут от попытки к попытке: всплеск 500 держится
                // минутами, и повторять его каждые 10 секунд бессмысленно.
                const pauses = profile.transientPausesMs;
                const pause = pauses?.length
                    ? (pauses[Math.min(attempt, pauses.length) - 1] ??
                      profile.busyPauseMs)
                    : profile.busyPauseMs;
                this.logger.warn(
                    `Bitrix ${String((error as AxiosError).response?.status)} ` +
                        `on ${method}, retrying in ${pause / 1000}s...`,
                );
                return pause;
            }
            case BITRIX_RETRY_KIND.diskSave:
                this.logger.warn(
                    `Bitrix Disk could not save a file (${BITRIX_DISK_SAVE_FAILED}) ` +
                        `on ${method}, retrying in ${profile.busyPauseMs / 1000}s...`,
                );
                return profile.busyPauseMs;
            default:
                return null;
        }
    }

    /**
     * Лог и алерт об ошибке вызова.
     *
     * Алерт в Telegram НЕ ожидается: раньше `await` стоял прямо на пути
     * ошибки, и каждый сбой дополнительно ждал ответа телеграма (у его
     * клиента нет таймаута) — на каждую попытку и каждый упавший чанк.
     *
     * `attempt` — какая это попытка и будет ли повтор: текст тревоги
     * начинается с пометки (см. attemptAlertNote). Вторая строка тревоги —
     * «Где: …» (приложение, операция, карточка), у пачки ещё «Команды».
     * Окончательный исход (повтора не будет) пишется в журнал сбоев
     * (meta.bitrixFailure), промежуточные попытки — как раньше.
     */
    protected reportError(
        error: unknown,
        method: string,
        data: unknown,
        attempt?: BitrixAttempt,
    ): void {
        const e = error as {
            message?: string;
            response?: { data?: unknown };
            toString?: () => string;
        };
        const message = e?.message ?? 'Unknown error';
        const responseText =
            e?.response?.data ?? e?.toString?.() ?? String(error);

        const status = (error as AxiosError).response?.status;
        // Содержимое файлов (disk.folder.uploadfile и т. п.) в лог не идёт:
        // вместо base64 остаются имя файла и «<N байт>».
        const payload = this.isErrorPayloadLogEnabled()
            ? ` | response: ${this.stringifyResponse(responseText)}` +
              ` | request: ${this.stringifyResponse(redactBitrixPayload(data))}`
            : '';
        // Ожидаемые «ошибки», которые вызывающий код обрабатывает сам —
        // телеграм-алерт не шлём (логи остаются). Правило и его
        // обоснование — в bitrix-benign-error.util.ts.
        const responseJson = JSON.stringify(responseText ?? '');
        const benignMarker = benignBitrixErrorMarker(method, responseJson);
        if (benignMarker) {
            this.logger.warn(
                `Bitrix [${method}]: ${benignMarker} (id ${requestedEntityId(data)}) — ` +
                    'обрабатывается вызывающим кодом, без алерта',
            );
            // Ни тревоги, ни записи в журнал — и слой пачки её не запишет.
            markBitrixFailureReported(error);
            return;
        }

        // Портал и id сущности — в самом тексте (03.11.2026: сотня
        // «crm.item.update 400» за ночь без намёка, какой портал и элемент;
        // транспорт в Telegram печатает только текст записи).
        const entityId = requestedEntityId(data);
        const where =
            `на ${this.domain}` + (entityId === '—' ? '' : `, id ${entityId}`);
        const note = attempt ? attemptAlertNote(attempt) : '';
        this.failures.callFailed({
            method,
            data,
            error,
            final: !attempt || attempt.retryInMs === null,
            logText:
                `${note}Error calling Bitrix [${method}] ${where}` +
                (status ? ` (HTTP ${status})` : '') +
                `: ${message}` +
                payload,
            alertText: `${note}Bitrix API error (${method}) ${where}: ${JSON.stringify(responseText)}`,
        });
    }

    /**
     * Учёт попытки: метрики всегда, предупреждение в лог — для медленных.
     *
     * Успешные одиночные вызовы раньше не оставляли следа вовсе, и фоновые
     * обходы были невидимы. Писать строку на КАЖДЫЙ вызов — утопить лог,
     * поэтому в лог идут только медленные, а счёт ведут метрики.
     */
    private observe(
        method: string,
        context: BitrixCallContext,
        result: BitrixRequestResult,
        startedAt: number,
        body?: unknown,
    ): void {
        const durationMs = Date.now() - startedAt;
        observeBitrixRequest({
            domain: this.domain,
            method,
            callClass: context.callClass,
            result,
            durationMs,
        });

        if (durationMs < SLOW_BITRIX_REQUEST_MS) return;
        const operating = readBitrixTime(body, 'operating');
        this.logger.warn(
            `Медленный вызов Bitrix [${method}] ${this.domain}: ` +
                `${(durationMs / 1000).toFixed(1)} с, ${result}, ` +
                `${context.callClass} (${context.source})` +
                (operating === null ? '' : `, operating ${operating} с`),
        );
    }
}
