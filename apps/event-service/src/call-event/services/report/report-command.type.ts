import { BatchCommand } from '../../../shared/batch/strict-batch';

/** Запись отчёта в Битрикс и слова о ней в сводке. */
export interface ReportCommand extends BatchCommand {
    /** Как назвать запись в сообщении об ошибке. */
    subject: string;
    /** Строка сводки, когда запись дошла. */
    done?: string;
}
