import { BitrixService } from '@/modules/bitrix';
import {
    isRowAlreadyWritten,
    orkElementCode,
    OrkHistoryRowWriter,
} from '../../../ork-history';
import {
    readStrictBatch,
    sendIndependentBatch,
} from '../../../shared/batch/strict-batch';
import { CallEventContext } from '../../lib/call-event.context';
import { buildReportRows } from '../../lib/call-report.rows';
import { ReportCommand } from './report-command.type';
import { taskCommands } from './task.commands';
import { timelineCommands } from './timeline.commands';

const SENT_BEFORE =
    'ℹ️ задачи и таймлайн ушли на прошлой попытке, ответ Битрикса потерялся';

/** Записывает отчёт менеджера: задачи, таймлайн и строки «ОРК История». */
export class CallReportWriter {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly ctx: CallEventContext,
    ) {}

    /**
     * Строки истории уходят последними: есть хоть одна — значит, дошло и
     * всё перед ней. Поэтому повтор досылает только строки, а их Битрикс
     * вторым экземпляром не примет.
     *
     * @returns строки сводки: что записано и что не удалось.
     */
    async write(isRepeat: boolean): Promise<string[]> {
        const rows = this.rowCommands();
        const isDelivered = isRepeat && (await this.hasRows(rows.length));
        const commands = isDelivered
            ? rows
            : [
                  ...taskCommands(this.bitrix, this.ctx),
                  ...timelineCommands(this.bitrix, this.ctx),
                  ...rows,
              ];
        const { failures } = await sendIndependentBatch(this.bitrix, commands);
        const errors = new Map(
            failures
                .filter(failure => !isRowAlreadyWritten(failure))
                .map(({ cmd, text }) => [cmd, text]),
        );
        return [
            ...(isDelivered ? [SENT_BEFORE] : []),
            ...commands.flatMap(({ cmd, subject, done }) => {
                const error = errors.get(cmd);
                if (error) return [`⚠️ ОШИБКА записи «${subject}»: ${error}`];
                return done ? [done] : [];
            }),
        ];
    }

    private rowCommands(): ReportCommand[] {
        const writer = new OrkHistoryRowWriter(this.bitrix, this.ctx.list);
        return buildReportRows(this.ctx).map(
            ({ params, subject, done }, index) => ({
                ...writer.add(`row_${index}`, this.rowKey(index), params),
                subject,
                done,
            }),
        );
    }

    private rowKey(index: number): string {
        return `call_${this.ctx.key}_${index}`;
    }

    /** Дошла ли до «ОРК Истории» хоть одна строка прошлой попытки. */
    private async hasRows(count: number): Promise<boolean> {
        const { list } = this.ctx;
        for (let index = 0; index < count; index++) {
            this.bitrix.batch.listItem.get(`row_${index}`, {
                IBLOCK_ID: String(list.bitrixId),
                ELEMENT_CODE: orkElementCode(list, this.rowKey(index)),
            });
        }
        const answers = await readStrictBatch(this.bitrix);
        return [...answers.values()].some(
            rows => Array.isArray(rows) && rows.length > 0,
        );
    }
}
