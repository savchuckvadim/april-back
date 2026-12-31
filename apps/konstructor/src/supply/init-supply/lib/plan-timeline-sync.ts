import {
    RpaCommentHelper,
    toBbText,
} from '../services/rpa-timeline-comment/lib/rpa-comment-helper.service';
import {
    baseTitleOf,
    DISK_ENTRY_KEY,
    type SupplyTimelineEntry,
} from './supply-timeline-entry';
import {
    isUntaggedComposition,
    isUntaggedDisk,
    readTimelineTag,
    shownTitleOf,
    timelineHash,
    timelineTitleOf,
    type TimelineTag,
} from './timeline-entry-tag';

/** Комментарий приложения, который уже лежит в ленте заявки. */
export interface TimelineComment {
    id: number;
    text: string;
}

/** Что сделать с лентой, чтобы в ней лежал ровно нынешний состав заявки. */
export interface TimelineSyncPlan {
    updates: { id: number; entry: SupplyTimelineEntry }[];
    /** Новые записи в порядке чтения. */
    adds: SupplyTimelineEntry[];
    /** Лишние записи: наборов, которых в заявке нет, копии и сделанные до меток. */
    removes: number[];
}

/** Заголовок записи о том, что поменялось. Метки у неё нет: это история. */
export const TIMELINE_CHANGES_TITLE = 'Заявка обновлена';

type TaggedComment = TimelineComment & TimelineTag;

interface KnownTimeline {
    /** По одной живой записи на имя: из копий это последняя записанная. */
    living: ReadonlyMap<string, TaggedComment>;
    copies: TimelineComment[];
    untagged: TimelineComment[];
}

const readTimeline = (comments: readonly TimelineComment[]): KnownTimeline => {
    const living = new Map<string, TaggedComment>();
    const copies: TimelineComment[] = [];
    const untagged: TimelineComment[] = [];
    // новые первыми: живой считается последняя
    for (const comment of [...comments].sort((a, b) => b.id - a.id)) {
        const tag = readTimelineTag(comment.text);
        if (!tag) {
            untagged.push(comment);
        } else if (living.has(tag.key)) {
            copies.push(comment);
        } else {
            living.set(tag.key, { ...comment, ...tag });
        }
    }
    return { living, copies, untagged };
};

/**
 * Сравнивает записи заявки с лентой. Запись узнаётся по метке: текст тот же —
 * остаётся как есть, другой — правится на месте, новой нет — добавляется, а
 * запись о наборе, которого в заявке больше нет, убирается. Записи других
 * процессов в план не попадают; комментарии людей сюда не приходят.
 */
export const planTimelineSync = (
    entries: readonly SupplyTimelineEntry[],
    comments: readonly TimelineComment[],
): TimelineSyncPlan => {
    const keys = new Set(entries.map(({ key }) => key));
    const { living, copies, untagged } = readTimeline(comments);

    const updates: TimelineSyncPlan['updates'] = [];
    const adds: SupplyTimelineEntry[] = [];
    for (const entry of entries) {
        const known = living.get(entry.key);
        if (!known) {
            adds.push(entry);
        } else if (known.hash !== timelineHash(entry)) {
            updates.push({ id: known.id, entry });
        }
    }

    const gone = [...living.values()].filter(
        // Диск мог не ответить: прежняя ссылка на папку верна и дальше
        ({ key }) => !keys.has(key) && key !== DISK_ENTRY_KEY,
    );
    const replaced = untagged.filter(
        ({ text }) =>
            isUntaggedComposition(text) ||
            (keys.has(DISK_ENTRY_KEY) && isUntaggedDisk(text)),
    );
    return {
        updates,
        adds,
        removes: [...copies, ...gone, ...replaced].map(({ id }) => id),
    };
};

/**
 * Отпечатки записей по заголовкам, какими их видит человек. Имена записей для
 * сравнения не годятся: убрали первый комплект — второй занял его место.
 * Продолжения длинной записи и одинаковые комплекты попадают под один заголовок.
 */
const hashesByTitle = (
    records: readonly { title: string; hash: string }[],
): ReadonlyMap<string, string> => {
    const hashes = new Map<string, string[]>();
    for (const { title, hash } of records) {
        const name = baseTitleOf(title);
        hashes.set(name, [...(hashes.get(name) ?? []), hash]);
    }
    return new Map(
        [...hashes].map(([name, list]) => [name, list.sort().join()]),
    );
};

/** Имена файлов, которых прежняя запись о папке не показывала. */
const newFilesOf = (
    entries: readonly SupplyTimelineEntry[],
    known: TaggedComment | undefined,
): readonly string[] => {
    const disk = entries.find(({ key }) => key === DISK_ENTRY_KEY);
    return disk && known && known.hash !== timelineHash(disk)
        ? (disk.files ?? [])
        : [];
};

/**
 * Что поменялось в заявке, которая уже была в работе. Правка на месте не
 * поднимает запись наверх, и без этого списка её не заметят. Прежние записи
 * остались как были или сравнивать не с чем: null.
 */
export const describeTimelineChanges = (
    entries: readonly SupplyTimelineEntry[],
    comments: readonly TimelineComment[],
): string | null => {
    const { living, untagged } = readTimeline(comments);
    if (untagged.some(({ text }) => isUntaggedComposition(text))) {
        return RpaCommentHelper.getList([
            'Прежние записи о составе заменены новыми',
        ]);
    }

    const isComposition = ({ key }: { key: string }): boolean =>
        key !== DISK_ENTRY_KEY;
    const before = hashesByTitle(
        [...living.values()]
            .filter(isComposition)
            .map(({ text, hash }) => ({ title: timelineTitleOf(text), hash })),
    );
    const after = hashesByTitle(
        entries.filter(isComposition).map(entry => ({
            title: shownTitleOf(entry),
            hash: timelineHash(entry),
        })),
    );
    const changed = [...after.keys()].filter(
        title => before.has(title) && before.get(title) !== after.get(title),
    );
    const gone = [...before.keys()].filter(title => !after.has(title));
    const files = newFilesOf(entries, living.get(DISK_ENTRY_KEY));
    // одни новые записи списка не требуют: они и так наверху ленты
    if (!changed.length && !gone.length && !files.length) return null;

    const groups: [string, readonly string[]][] = [
        ['Изменены записи:', changed],
        [
            'Новые записи:',
            [...after.keys()].filter(title => !before.has(title)),
        ],
        ['Убраны записи:', gone],
        ['Новые документы:', files],
    ];
    return RpaCommentHelper.getListWithBold(
        groups
            .filter(([, names]) => names.length)
            .map(([head, names]) => ({
                head,
                value: toBbText(names.join('; ')),
            })),
    );
};
