import { BitrixService } from '@/modules/bitrix';
import { toTimelineComment } from '@lib/bitrix/consts/timeline.consts';
import { CallEventContext } from '../../lib/call-event.context';
import { buildTimelineText } from '../../lib/timeline-text';
import { ReportCommand } from './report-command.type';

/** Итог коммуникации в таймлайн сделки и компании. */
export const timelineCommands = (
    bitrix: BitrixService,
    ctx: CallEventContext,
): ReportCommand[] => {
    const text = buildTimelineText(ctx);
    if (!text) return [];
    const comment = toTimelineComment([text]);
    const command = (
        type: 'deal' | 'company',
        id: number,
        subject: string,
    ): ReportCommand => ({
        cmd: `timeline_${type}`,
        subject,
        queue: () =>
            bitrix.batch.timeline.addTimelineComment(`timeline_${type}`, {
                ENTITY_ID: id,
                ENTITY_TYPE: type,
                COMMENT: comment,
            }),
    });
    return [
        ...(ctx.dealId ? [command('deal', ctx.dealId, 'таймлайн сделки')] : []),
        command('company', ctx.companyId, 'таймлайн компании'),
    ];
};
