import type { JobOptions } from 'bull';
import type { DealSendJobDto } from '../dto/deal-send-job.dto';

/**
 * Задание записи сделки. Повторяет запись только оно, без ядра Битрикса (см.
 * DealSendWriterService): четыре попытки с паузами 2, 6 и 14 с. Больше не нужно:
 * фронт опрашивает статус ограниченное время (новый 35 с, легаси 90 с), и сбой
 * должен уложиться в это окно, иначе менеджер о нём не узнает.
 *
 * Готовые задания живут сутки (статус успевают опросить, Redis не растёт),
 * упавшие — неделю: по ним разбирают инциденты.
 */
export const DEAL_SEND_JOB_OPTIONS: Omit<JobOptions, 'jobId'> = {
    attempts: 4,
    backoff: { type: 'exponential', delay: 2_000 },
    removeOnComplete: { age: 24 * 60 * 60, count: 5_000 },
    removeOnFail: { age: 7 * 24 * 60 * 60 },
};

/**
 * Битрикс отверг запись (4xx): на третьей попытке задание останавливается, и
 * причина попадает в статус, пока менеджер ещё ждёт. Две попытки до неё — на
 * случай разового отказа.
 */
export const DEAL_WRITE_REJECTED_ATTEMPTS = 3;

/**
 * Создание сделки фоном: паузы 3, 9, 21, 45, 93, 189 и 381 с, всего больше
 * двенадцати минут — всплеск 5xx на портале длится несколько. Битрикс не
 * ответил на создание — минуту он ещё может дописывать сделку
 * (DEAL_CREATE_SETTLE_MS), поэтому первые повторы только ищут её по метке, а
 * новую создаёт пятая попытка. Хранятся задания столько же, сколько и запись.
 */
export const DEAL_CREATE_JOB_OPTIONS: Omit<JobOptions, 'jobId'> = {
    ...DEAL_SEND_JOB_OPTIONS,
    attempts: 8,
    backoff: { type: 'exponential', delay: 3_000 },
};

/**
 * Сколько очередь ждёт ответа Битрикса на создание. Запрос менеджера больше не
 * держит соединение, поэтому медленный портал успевает ответить сам, и искать
 * сделку по метке приходится реже. Поля и строки идут с обычным сроком.
 */
export const DEAL_CREATE_BITRIX_TIMEOUT_MS = 90_000;

/** Ключ «последнего сохранения» живёт дольше упавших заданий (неделя). */
export const DEAL_SEND_LATEST_TTL_SEC = 7 * 24 * 60 * 60;

/**
 * Последнее сохранение сделки (или элемента смарта) — operationId. Задание,
 * которое не последнее, ничего не пишет: иначе повтор старого сохранения
 * после паузы или параллельный воркер перетёр бы более новые данные.
 */
export const dealSendLatestKey = (
    job: Pick<DealSendJobDto, 'domain' | 'dealId' | 'target'>,
): string =>
    job.target?.kind === 'smart'
        ? `konstructor:deal-send:latest:${job.domain}:smart:${job.target.entityTypeId}:${job.target.smartId}`
        : `konstructor:deal-send:latest:${job.domain}:deal:${job.dealId}`;

/**
 * Последнее нажатие «Создать сделку» одним ключом, пока номера сделки ещё нет:
 * повторное нажатие несёт более новую сборку, и пишет её оно.
 */
export const dealCreateLatestKey = (
    domain: string,
    requestKey: string,
): string => `konstructor:deal-send:latest:${domain}:create:${requestKey}`;

/** Текст ошибки Bitrix (axios: response.data) или обычной ошибки. */
export const describeDealSendError = (error: unknown): string => {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    if (data) return JSON.stringify(data);
    return error instanceof Error ? error.message : String(error);
};
