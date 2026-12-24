import { INestApplication, Logger, LoggerService } from '@nestjs/common';
import {
    formatScheduleLines,
    ScheduleReport,
    stopAppSchedule,
} from './standby-mode';

/** Текст предупреждения о репетиции для лога и Telegram. */
export const formatRehearsalReport = (report: ScheduleReport): string =>
    [
        '🎭 Репетиция (APP_ROLE=rehearsal): приложение отвечает и разбирает очереди, но по расписанию само не действует.',
        ...formatScheduleLines(report),
        '• воркеры очередей работают',
    ].join('\n');

/**
 * Перевести уже инициализированное приложение в режим репетиции: кроны,
 * интервалы и таймауты остановлены, воркеры очередей работают.
 *
 * Зачем отдельно от режима ожидания: на узле с паузой очередей нельзя
 * проверить ни отчёт, ни документ, ни событие по WebSocket — всё это
 * приходит из очереди. Репетиция выполняет только то, о чём узел попросили
 * запросом; по расписанию он по-прежнему молчит.
 *
 * Вызывать после `app.init()`, как и режим ожидания.
 */
export const applyRehearsalMode = async (
    app: INestApplication,
    logger: LoggerService = new Logger('RehearsalMode'),
): Promise<ScheduleReport> => {
    const report = await stopAppSchedule(app);
    logger.warn(formatRehearsalReport(report), { telegram: true });
    return report;
};
