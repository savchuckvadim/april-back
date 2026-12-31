import { Injectable, Logger } from '@nestjs/common';
import { bitrixErrorText, type BitrixService } from '@lib/bitrix';
import { bitrixRetryKind } from '@lib/bitrix/core/base/bitrix-retry.util';
import { RPA_TIMELINE_COMMENT_ACTION } from '@lib/bitrix/domain/rpa/timeline';
import {
    describeTimelineChanges,
    planTimelineSync,
    TIMELINE_CHANGES_TITLE,
    type TimelineComment,
    type TimelineSyncPlan,
} from '../../lib/plan-timeline-sync';
import type { SupplyTimelineEntry } from '../../lib/supply-timeline-entry';
import { toTaggedComment } from '../../lib/timeline-entry-tag';
import { RpaCommentHelper } from './lib/rpa-comment-helper.service';

/** Лента одной заявки. */
export interface RpaTimelineTarget {
    typeId: number;
    itemId: number;
    /** Куда ведёт заголовок записи: карточка сделки, без сделки сама заявка. */
    cardUrl: string;
    /** Заявка создана этим же запросом: наших записей в ленте ещё нет. */
    isNew: boolean;
}

/** Всё, что надо сделать с лентой за один заход. */
interface TimelineWork extends TimelineSyncPlan {
    /** Готовая запись об изменениях; менять нечего или она уже в ленте: null. */
    note: string | null;
}

const noteOf = (changes: string | null): string | null =>
    changes &&
    RpaCommentHelper.toCommentDescription(TIMELINE_CHANGES_TITLE, changes);

/**
 * Держит в ленте заявки ровно нынешний состав. Записи узнаются по меткам
 * (`timeline-entry-tag`), поэтому повторная отправка правит прежние вместо
 * того, чтобы дописывать ещё один комплект записей рядом.
 */
@Injectable()
export class RpaTimelineSyncService {
    private readonly logger = new Logger(RpaTimelineSyncService.name);

    /**
     * Приводит ленту к переданным записям (порядок чтения: первая сверху).
     * Сбой не роняет заявку: возвращается причина для менеджера, а повторная
     * отправка допишет недостающее без копий.
     */
    async sync(
        bitrix: BitrixService,
        target: RpaTimelineTarget,
        entries: readonly SupplyTimelineEntry[],
    ): Promise<string | null> {
        const { comments, warning } = await this.readKnown(bitrix, target);
        const note = noteOf(describeTimelineChanges(entries, comments));
        try {
            const leftover = await this.apply(bitrix, target, {
                ...planTimelineSync(entries, comments),
                note,
            });
            return warning ?? leftover;
        } catch (error) {
            this.logger.warn(
                `Лента заявки ${target.typeId}:${target.itemId}, второй заход: ${bitrixErrorText(error)}`,
            );
            const lastId = Math.max(0, ...comments.map(({ id }) => id));
            return await this.applyRest(bitrix, target, entries, note, lastId);
        }
    }

    /**
     * Прежние записи. Лента не прочиталась: состав всё равно пишется новыми
     * записями, как до меток, потому что без него заявку не обработать.
     */
    private async readKnown(
        bitrix: BitrixService,
        target: RpaTimelineTarget,
    ): Promise<{ comments: TimelineComment[]; warning: string | null }> {
        if (target.isNew) return { comments: [], warning: null };
        try {
            return {
                comments: await this.readOwn(bitrix, target),
                warning: null,
            };
        } catch (error) {
            return {
                comments: [],
                warning: `Прежние записи о составе остались в ленте заявки рядом с новыми: ${bitrixErrorText(error)}`,
            };
        }
    }

    /**
     * Второй заход после сбоя: лента читается заново, и по меткам видно, что
     * уже записано. Возвращает причину, если и он не удался. `lastId`: запись
     * новее неё с тем же списком изменений оставил первый заход.
     */
    private async applyRest(
        bitrix: BitrixService,
        target: RpaTimelineTarget,
        entries: readonly SupplyTimelineEntry[],
        note: string | null,
        lastId: number,
    ): Promise<string | null> {
        try {
            const comments = await this.readOwn(bitrix, target);
            const isNoted = comments.some(
                ({ id, text }) => id > lastId && text === note,
            );
            return await this.apply(bitrix, target, {
                ...planTimelineSync(entries, comments),
                note: isNoted ? null : note,
            });
        } catch (error) {
            return `Состав записан в ленту заявки не полностью: ${bitrixErrorText(error)}. Отправьте заявку ещё раз`;
        }
    }

    /**
     * Комментарии, которые написало само приложение: их автор — пользователь
     * подключения. Сотрудник мог вставить нашу запись в свой комментарий
     * вместе с меткой, и правка или удаление стёрли бы его текст.
     */
    private async readOwn(
        bitrix: BitrixService,
        { typeId, itemId }: RpaTimelineTarget,
    ): Promise<TimelineComment[]> {
        // по очереди: параллельных запросов к одному порталу не бывает
        const records = await bitrix.rpaTimeline.listAll(typeId, itemId);
        const author = await bitrix.user.getCurrent();
        const authorId = Number(author.result?.ID);
        if (!authorId) {
            throw new Error('Битрикс не назвал пользователя подключения');
        }
        return records
            .filter(
                ({ action, userId }) =>
                    action === RPA_TIMELINE_COMMENT_ACTION &&
                    Number(userId) === authorId,
            )
            .map(({ id, description }) => ({
                id: Number(id),
                text: description ?? '',
            }));
    }

    /**
     * Порядок важен для повтора после сбоя. Сначала новые записи и список
     * изменений, потом правки на месте: иначе поправленное уже не отличалось
     * бы от нового состава, и о нём никто бы не узнал. Лишнее убирается
     * последним, когда замена на месте. Возвращает, что убрать не удалось.
     */
    private async apply(
        bitrix: BitrixService,
        target: RpaTimelineTarget,
        { updates, adds, removes, note }: TimelineWork,
    ): Promise<string | null> {
        // лента показывает новые записи сверху, поэтому первая пишется последней
        for (const entry of [...adds].reverse()) {
            await this.add(
                bitrix,
                target,
                toTaggedComment(entry, target.cardUrl),
            );
        }
        if (note) await this.add(bitrix, target, note);
        for (const { id, entry } of updates) {
            await this.update(bitrix, target, id, entry);
        }
        return await this.remove(bitrix, target, removes);
    }

    /**
     * Правка на месте. Отказ, который повтором не лечится (запись уже
     * удалили), даёт новую запись: состав должен быть в ленте.
     */
    private async update(
        bitrix: BitrixService,
        target: RpaTimelineTarget,
        id: number,
        entry: SupplyTimelineEntry,
    ): Promise<void> {
        const text = toTaggedComment(entry, target.cardUrl);
        try {
            await bitrix.rpaTimeline.updateComment(id, text);
        } catch (error) {
            if (bitrixRetryKind(error) !== null) throw error;
            this.logger.warn(
                `Запись ${id} заявки ${target.typeId}:${target.itemId} не правится: ${bitrixErrorText(error)}`,
            );
            await this.add(bitrix, target, text);
        }
    }

    /**
     * Удаление по одной: отказ на одной записи не мешает убрать остальные.
     * Возвращает замечание для менеджера, если что-то осталось. Повтора внутри
     * вызова нет: после потерянного ответа он получил бы отказ «записи нет», и
     * менеджер прочитал бы, что она осталась. Такой сбой разберёт второй заход.
     */
    private async remove(
        bitrix: BitrixService,
        target: RpaTimelineTarget,
        ids: readonly number[],
    ): Promise<string | null> {
        let refusal: string | null = null;
        for (const id of ids) {
            try {
                await bitrix.rpaTimeline.deleteComment(id, { retries: 0 });
            } catch (error) {
                if (bitrixRetryKind(error) !== null) throw error;
                refusal = bitrixErrorText(error);
                this.logger.warn(
                    `Лишняя запись ${id} заявки ${target.typeId}:${target.itemId} не удаляется: ${refusal}`,
                );
            }
        }
        return refusal === null
            ? null
            : `В ленте заявки остались прежние записи о составе: ${refusal}`;
    }

    /** Без повтора внутри вызова: потерянный ответ разберёт второй заход. */
    private async add(
        bitrix: BitrixService,
        { typeId, itemId }: RpaTimelineTarget,
        description: string,
    ): Promise<void> {
        await bitrix.rpaTimeline.addComment(
            { typeId, itemId, fields: { description } },
            { retries: 0 },
        );
    }
}
