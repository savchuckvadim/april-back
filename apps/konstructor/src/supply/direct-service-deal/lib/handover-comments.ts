import {
    crmCardUrl,
    timelineBold,
    timelineLink,
    timelineLinkLine,
    timelineText,
    toTimelineCommentDirect,
} from '@lib/bitrix/consts/timeline.consts';
import { buildDiskCommentLine } from '../../init-supply/lib/init-supply-disk';

/** Что печатает комментарий о передаче в обеих сделках. */
export interface HandoverCommentInput {
    domain: string;
    /** Заголовок записи. */
    title: string;
    /** Подпись ссылки на вторую сделку: «Сделка продажи», «Сервисная сделка». */
    dealLabel: string;
    dealId: number;
    dealTitle: string;
    /** Рег. лист из окна передачи; пусто — строки нет. */
    registrationList: string;
    armIds: readonly string[];
    /** Папка документов на Диске; документы не легли — null. */
    folderUrl: string | null;
}

/** Комментарий о передаче: ссылка на вторую сделку, АРМ и папка документов. */
export const buildHandoverComment = (input: HandoverCommentInput): string =>
    toTimelineCommentDirect([
        timelineBold(input.title),
        timelineLinkLine(
            input.dealLabel,
            crmCardUrl(input.domain, 'deal', input.dealId),
            input.dealTitle || `Сделка ${input.dealId}`,
        ),
        input.registrationList
            ? `Рег. лист: ${timelineText(input.registrationList)}`
            : '',
        input.armIds.length
            ? `АРМ id комплектов: ${timelineText(input.armIds.join(', '))}`
            : '',
        input.folderUrl ? buildDiskCommentLine(input.folderUrl) : '',
    ]);

/**
 * Страница состава из заявки RPA (BB-код) → комментарий ленты сделки.
 *
 * Лента CRM показывает BB-разметку буквально, жирный и ссылки в ней пишутся
 * HTML (см. timeline.consts). Угловые скобки из данных убираются до разбора,
 * чтобы название компании не сломало разметку.
 */
export const toDealTimelinePage = (title: string, bbText: string): string =>
    toTimelineCommentDirect([
        timelineBold(title),
        timelineText(bbText)
            .replace(
                /\[url=([^\]]*)\]([\s\S]*?)\[\/url\]/g,
                (_match, url: string, label: string) =>
                    timelineLink(url, label),
            )
            .replace(/\[b\]/g, '<b>')
            .replace(/\[\/b\]/g, '</b>')
            .replace(/\[color=[^\]]*\]|\[\/color\]/g, ''),
    ]);
