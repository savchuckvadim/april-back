import {
    BxRpaTimelineService,
    RPA_TIMELINE_COMMENT_ACTION,
    type IBxRpaCommentAddRequest,
    type IBxRpaTimelineRecord,
} from '@lib/bitrix/domain/rpa/timeline';
import type { BitrixService } from '@lib/bitrix';
import type { BitrixBaseApi } from '@lib/bitrix/core/base/bitrix-base-api';
import { timelineTitleOf } from '../lib/timeline-entry-tag';

/** Автор комментариев приложения: пользователь подключения к порталу. */
const APP_USER_ID = 187;

/** Записей на странице rpa.timeline.listForItem. */
const PAGE_SIZE = 50;

/** Поля запросов rpa.* из ленты: у чтения, записи, правки и удаления свои. */
type TimelineRequest = IBxRpaCommentAddRequest & { id: number; start: number };

/**
 * Лента заявки RPA в памяти. Ведёт себя как Битрикс: id растут, список
 * приходит новыми вперёд. `writes` помнит порядок записей.
 */
export class FakeRpaTimeline {
    private records: IBxRpaTimelineRecord[] = [];
    private lastId = 100;
    readonly writes: string[] = [];

    readonly getCurrentUser = jest.fn(() =>
        Promise.resolve({ result: { ID: String(APP_USER_ID) } }),
    );

    readonly listAll = jest.fn<Promise<IBxRpaTimelineRecord[]>, number[]>(() =>
        Promise.resolve([...this.records].reverse()),
    );

    readonly addComment = jest.fn<
        Promise<{ result: { comment: IBxRpaTimelineRecord } }>,
        [IBxRpaCommentAddRequest, { retries: number }?]
    >(request => {
        const comment = this.put(request.fields.description);
        this.writes.push(`add ${timelineTitleOf(comment.description!)}`);
        return Promise.resolve({ result: { comment } });
    });

    readonly updateComment = jest.fn((id: number, description: string) => {
        const comment = this.get(id);
        comment.description = description;
        this.writes.push(`update ${timelineTitleOf(description)}`);
        return Promise.resolve({ result: { comment } });
    });

    readonly deleteComment = jest.fn<
        Promise<{ result: null }>,
        [number, { retries: number }?]
    >(id => {
        const comment = this.get(id);
        this.records = this.records.filter(record => record !== comment);
        this.writes.push(`delete ${timelineTitleOf(comment.description!)}`);
        return Promise.resolve({ result: null });
    });

    /** Части Битрикса, через которые работает лента. */
    bitrix(): BitrixService {
        return {
            rpaTimeline: this,
            user: { getCurrent: this.getCurrentUser },
        } as unknown as BitrixService;
    }

    /** Та же лента через настоящий сервис библиотеки: она приходит страницами. */
    pagedBitrix(): BitrixService {
        const callType = async (
            _namespace: string,
            _entity: string,
            method: string,
            data: TimelineRequest,
        ) => {
            if (method === 'add') return this.addComment(data);
            if (method === 'update') {
                return this.updateComment(data.id, data.fields.description);
            }
            if (method === 'delete') return this.deleteComment(data.id);
            const timeline = (await this.listAll()).slice(
                data.start,
                data.start + PAGE_SIZE,
            );
            return { result: { timeline } };
        };
        return {
            rpaTimeline: new BxRpaTimelineService().clone({
                callType,
            } as unknown as BitrixBaseApi),
            user: { getCurrent: this.getCurrentUser },
        } as unknown as BitrixService;
    }

    /** Готовая запись в ленте: комментарий или служебная. */
    put(
        description: string,
        over: Partial<IBxRpaTimelineRecord> = {},
    ): IBxRpaTimelineRecord {
        this.lastId += 1;
        const record: IBxRpaTimelineRecord = {
            id: this.lastId,
            typeId: 9,
            itemId: 77,
            createdTime: '2026-12-31T20:00:00+03:00',
            userId: APP_USER_ID,
            title: null,
            description,
            action: RPA_TIMELINE_COMMENT_ACTION,
            isFixed: false,
            ...over,
        };
        this.records.push(record);
        return record;
    }

    /** Тексты записей, как их видит человек: сверху вниз. */
    texts(): string[] {
        return [...this.records]
            .reverse()
            .map(({ description }) => description ?? '');
    }

    /** Заголовки записей сверху вниз, без разметки. */
    titles(): string[] {
        return this.texts().map(timelineTitleOf);
    }

    private get(id: number): IBxRpaTimelineRecord {
        const record = this.records.find(item => item.id === id);
        if (!record) throw new Error(`Запись ${id} не найдена`);
        return record;
    }
}
