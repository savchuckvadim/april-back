import { createHash } from 'crypto';
import {
    RPA_HEADER_PREFIX,
    RpaCommentHelper,
} from '../services/rpa-timeline-comment/lib/rpa-comment-helper.service';
import type { SupplyTimelineEntry } from './supply-timeline-entry';

/**
 * Метка записи ленты. Лежит в адресе ссылки на заголовке, человек видит
 * обычный заголовок, а повторная отправка заявки узнаёт по ней свою запись:
 * `[b][url=https://…/crm/deal/details/35018/#kst-v9001-c2.1a2b3c4d]Поставка: …[/url][/b]`.
 */
export interface TimelineTag {
    /** Что это за запись (см. `SupplyTimelineEntry.key`). */
    key: string;
    /** Отпечаток заголовка и текста: по нему видно, что запись изменилась. */
    hash: string;
}

/** Регистр тегов не важен: запись могли поправить в карточке заявки. */
const TAG = /^\[b\]\[url=[^\]\s]*#kst-([a-z0-9-]+)\.([0-9a-f]{8})\]/i;

/**
 * Записи о составе, сделанные до меток: «Поставка», «Перезаключение: Вариант 1».
 * С тех же слов начинается «Поставка: Новая Сделка» (init-deal), но цветных
 * заголовков разделов у неё нет.
 */
const UNTAGGED_COMPOSITION =
    /^\[b\](?:Поставка|Перезаключение)(?:: [^\n]*)?\[\/b\]\s*\n/;

/** Ссылка на папку Диска, записанная до меток. */
const UNTAGGED_DISK =
    /^\[b\]Документы (?:поставки|перезаключения)\[\/b\]\s*\n\[b\]\[url=/;

export const timelineHash = ({
    title,
    description,
}: SupplyTimelineEntry): string =>
    createHash('sha256')
        .update(`${title}\n${description}`)
        .digest('hex')
        .slice(0, 8);

/** Текст комментария с меткой; `cardUrl` открывается по нажатию на заголовок. */
export const toTaggedComment = (
    entry: SupplyTimelineEntry,
    cardUrl: string,
): string =>
    RpaCommentHelper.toCommentDescription(
        RpaCommentHelper.getLink(
            `${cardUrl}#kst-${entry.key}.${timelineHash(entry)}`,
            entry.title,
        ),
        entry.description,
    );

/** Метка записи; у чужих комментариев и записей до меток её нет. */
export const readTimelineTag = (text: string): TimelineTag | null => {
    const match = TAG.exec(text);
    return match ? { key: match[1], hash: match[2] } : null;
};

export const isUntaggedComposition = (text: string): boolean =>
    UNTAGGED_COMPOSITION.test(text) && text.includes(RPA_HEADER_PREFIX);

export const isUntaggedDisk = (text: string): boolean =>
    UNTAGGED_DISK.test(text);

/** Заголовок комментария без разметки. */
export const timelineTitleOf = (text: string): string =>
    text
        .split('\n')[0]
        .replace(/\[[^\]]*\]/g, '')
        .trim();

/** Заголовок новой записи таким, каким его покажет лента. */
export const shownTitleOf = (entry: SupplyTimelineEntry): string =>
    timelineTitleOf(toTaggedComment(entry, ''));
