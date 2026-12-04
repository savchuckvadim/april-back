import {
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../lib/event-report-bitrix.error';

/** Что увидит человек в админке, когда «Дослать KPI» не прошёл. */
export const KPI_RESEND_MESSAGE = {
    notFound:
        'Отчёт не найден в журнале: он хранится 3 дня. Восстановите строки вручную.',
    noClient:
        'В отчёте нет клиента (компании, сделки или лида) — строки не к чему привязать. Ничего не записано.',
    read: 'Битрикс не ответил — карточки клиента не прочитаны, ничего не записано. Повторите через минуту.',
    nearby: 'Не удалось проверить, какие строки уже есть в списках, — ничего не записано. Повторите предпросмотр через минуту.',
    write: 'Битрикс не подтвердил запись строк — часть могла сохраниться. Запустите предпросмотр: он покажет, какие строки уже есть.',
    other: 'Не удалось собрать строки KPI — ничего не записано. Подробности — в журнале сервера.',
} as const;

/** Отказ «Дослать KPI» с текстом для человека и технической причиной. */
export class KpiResendError extends Error {
    constructor(
        readonly screen: string,
        readonly detail: string,
    ) {
        super(detail);
        this.name = 'KpiResendError';
    }
}

export interface KpiResendFailureText {
    screen: string;
    detail: string;
}

/**
 * Текст отказа: свой отказ — как есть; сбой Битрикса на чтении карточек
 * — «ничего не записано»; прочее случилось до записи (запись оборачивается
 * в KpiResendError сама), поэтому тоже «ничего не записано».
 */
export const describeKpiResendFailure = (
    error: unknown,
): KpiResendFailureText => {
    if (error instanceof KpiResendError) {
        return { screen: error.screen, detail: error.detail };
    }
    const detail = error instanceof Error ? error.message : String(error);
    if (error instanceof EventReportBitrixError) {
        return {
            screen:
                error.stage === EVENT_REPORT_BITRIX_STAGE.read
                    ? KPI_RESEND_MESSAGE.read
                    : KPI_RESEND_MESSAGE.write,
            detail,
        };
    }
    return { screen: KPI_RESEND_MESSAGE.other, detail };
};
