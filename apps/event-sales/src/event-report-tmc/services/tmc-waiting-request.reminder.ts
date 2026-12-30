import { crmCardUrl } from '@lib/bitrix/consts/timeline.consts';
import { isWithinWorkingHours } from '@lib/portal-working-hours';
import { pushLink } from '../../event-report/services/deal/deal-notice.util';
import { reminderMarkerKey } from '../constants/tmc-approval-cache.const';
import {
    approverIdOf,
    dueReminderOf,
    TMC_REMINDER_KIND,
    TmcReminderKind,
    TmcRequestRow,
} from '../lib/tmc-waiting-request';
import { TmcWatchMarks, TmcWatchRun } from './tmc-watch.types';

/**
 * Напоминания о заявке, которую никто не согласовал: тому, чья очередь
 * решать, и сотруднику ТМЦ. По одному на вид, стадию и дату презентации:
 * заявка перешла дальше или дату сменили — отсчёт новый.
 *
 * Не @Injectable — bitrix привязан к домену (правило CLAUDE.md).
 */
export class TmcWaitingRequestReminder {
    constructor(
        private readonly run: TmcWatchRun,
        private readonly marks: TmcWatchMarks,
    ) {}

    /** true — напомнили (в холостом ходе — напомнили бы). */
    async handle(request: TmcRequestRow, stageCode: string): Promise<boolean> {
        const { now, hours, tz, options, bitrix, warnings } = this.run;
        const kind = dueReminderOf(request, now, hours, tz);
        if (!kind) return false;
        // Ночью руководителя не будим; о близкой презентации — в любое время.
        if (
            kind === TMC_REMINDER_KIND.waiting &&
            !isWithinWorkingHours(hours, now, tz)
        ) {
            return false;
        }
        const recipients = [
            ...new Set([approverIdOf(request, stageCode), request.tmcId]),
        ].filter(id => id > 0);
        if (!recipients.length) return false;

        const marker = reminderMarkerKey(
            request.rpaItemId,
            kind,
            stageCode,
            request.deadline?.toCrmDateTime() ?? '',
        );
        if (await this.marks.has(marker)) return false;
        if (options.dryRun) return true;

        // Метка до отправки: повтор каждые полчаса хуже потерянного сигнала.
        await this.marks.put(marker);
        for (const userId of recipients) {
            try {
                await bitrix.imNotify.systemAdd({
                    USER_ID: userId,
                    MESSAGE: this.messageOf(request, kind),
                    TAG: `TMC-WAITING-${request.rpaItemId}-${kind}`,
                });
            } catch (error) {
                warnings.push(
                    `напоминание о заявке ${request.rpaItemId} сотруднику ${userId} не отправлено: ${(error as Error).message}`,
                );
            }
        }
        return true;
    }

    private messageOf(request: TmcRequestRow, kind: TmcReminderKind): string {
        const deal = request.tmcDealId
            ? `, сделка ${pushLink(
                  crmCardUrl(this.run.domain, 'deal', request.tmcDealId),
                  `#${request.tmcDealId}`,
              )}`
            : '';
        const date = request.deadline
            ? ` Дата презентации: ${request.deadline.toCrmDateTime().slice(0, 16)}.`
            : '';
        return kind === TMC_REMINDER_KIND.soon
            ? `Презентация скоро, а заявка ТМЦ ещё не согласована${deal}.${date}`
            : `Заявка ТМЦ на презентацию ждёт решения больше рабочего дня${deal}.${date}`;
    }
}
