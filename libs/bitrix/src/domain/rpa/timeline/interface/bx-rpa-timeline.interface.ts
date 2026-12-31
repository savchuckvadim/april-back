/** Вид записи ленты: комментарий человека или приложения. У служебных записей (смена стадии, задание) он другой. */
export const RPA_TIMELINE_COMMENT_ACTION = 'comment';

/** Запись ленты элемента RPA, как её отдаёт rpa.timeline.listForItem. */
export interface IBxRpaTimelineRecord {
    id: number;
    typeId: number;
    itemId: number;
    /** Когда запись создана, ISO 8601. */
    createdTime: string;
    /** Автор: у комментариев приложения это пользователь подключения. */
    userId: number;
    title: string | null;
    /** Текст в том виде, в каком его записали: BB-разметка и адреса ссылок на месте. */
    description: string | null;
    action: string | null;
    isFixed: boolean;
    data?: Record<string, unknown> | null;
}

/** Параметры rpa.timeline.listForItem. Страница 50 записей, новые первыми. */
export interface IBxRpaTimelineListRequest {
    typeId: number | string;
    itemId: number;
    /** Сдвиг страницы: 0, 50, 100… */
    start?: number;
}

export interface IBxRpaTimelineListResponse {
    timeline: IBxRpaTimelineRecord[];
}

/**
 * Поля комментария. `files` не описаны намеренно: rpa.comment.update без
 * этого поля открепляет файлы комментария, а наши комментарии идут без файлов.
 */
export interface IBxRpaCommentFields {
    /** Текст комментария, BB-разметка. */
    description: string;
}

export interface IBxRpaCommentAddRequest {
    typeId: number | string;
    itemId: number;
    fields: IBxRpaCommentFields;
}

export interface IBxRpaCommentUpdateRequest {
    id: number;
    fields: IBxRpaCommentFields;
}

export interface IBxRpaCommentDeleteRequest {
    id: number;
}

/** Ответ rpa.comment.add и rpa.comment.update: запись ленты с комментарием. */
export interface IBxRpaCommentResponse {
    comment: IBxRpaTimelineRecord;
}
