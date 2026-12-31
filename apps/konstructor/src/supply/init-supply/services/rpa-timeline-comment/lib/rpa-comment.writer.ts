import { BitrixService } from '@lib/bitrix';
import { RpaCommentHelper } from './rpa-comment-helper.service';

export interface RpaCommentEntry {
    typeId: number;
    itemId: number;
    /** Заголовок записи — первой жирной строкой комментария. */
    title: string;
    /** Тело в BB-коде (`RpaCommentHelper`). */
    description: string;
}

/**
 * Разовый комментарий в таймлайн заявки RPA: «Новая Сделка», «Задача для
 * бухгалтера». Записи о составе ведёт `RpaTimelineSyncService`, эти он не
 * трогает.
 *
 * Раньше писали `rpa.timeline.add` с HTML; с 26.11.2026 на gsr описание такой
 * записи выводится простым текстом. Автор комментария — пользователь
 * подключения к порталу: указать другого `rpa.comment.add` не позволяет.
 */
export const addRpaComment = async (
    bitrix: BitrixService,
    entry: RpaCommentEntry,
): Promise<void> => {
    await bitrix.rpaTimeline.addComment({
        typeId: entry.typeId,
        itemId: entry.itemId,
        fields: {
            description: RpaCommentHelper.toCommentDescription(
                entry.title,
                entry.description,
            ),
        },
    });
};
