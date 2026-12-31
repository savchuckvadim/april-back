import { Logger } from '@nestjs/common';
import { BitrixBaseApi } from 'src/modules/bitrix/core/base/bitrix-base-api';
import type { BitrixCallOptions } from 'src/modules/bitrix/core/base/call-api.service';
import type {
    IBxRpaCommentAddRequest,
    IBxRpaTimelineRecord,
} from '../interface/bx-rpa-timeline.interface';
import { BxRpaTimelineRepository } from '../repository/bx-rpa-timeline.repository';

/** Записей на странице rpa.timeline.listForItem. */
const PAGE_SIZE = 50;

/** Сколько страниц ленты читаем: у заявки поставки записей на порядок меньше. */
const MAX_PAGES = 20;

/** Лента элемента RPA и комментарии в ней. */
export class BxRpaTimelineService {
    private readonly logger = new Logger(BxRpaTimelineService.name);
    private repo: BxRpaTimelineRepository;

    clone(api: BitrixBaseApi): BxRpaTimelineService {
        const instance = new BxRpaTimelineService();
        instance.init(api);
        return instance;
    }

    init(api: BitrixBaseApi) {
        this.repo = new BxRpaTimelineRepository(api);
    }

    /**
     * Все записи ленты элемента, новые первыми, каждая один раз. Страницы
     * отсчитываются от начала ленты: появилась новая запись, пока читали, —
     * последняя запись страницы придёт ещё раз на следующей. Лента длиннее
     * предела отдаётся без самых старых записей, об этом пишется в журнал.
     */
    async listAll(
        typeId: number | string,
        itemId: number,
    ): Promise<IBxRpaTimelineRecord[]> {
        const records = new Map<number, IBxRpaTimelineRecord>();
        for (let page = 0; page < MAX_PAGES; page += 1) {
            const response = await this.repo.listForItem({
                typeId,
                itemId,
                start: page * PAGE_SIZE,
            });
            const chunk = response.result?.timeline ?? [];
            for (const record of chunk) records.set(Number(record.id), record);
            if (chunk.length < PAGE_SIZE) return [...records.values()];
        }
        this.logger.warn(
            `Лента элемента RPA ${typeId}:${itemId} прочитана не до конца: предел ${MAX_PAGES * PAGE_SIZE} записей`,
        );
        return [...records.values()];
    }

    /**
     * Новый комментарий. Повтор после потерянного ответа даёт дубль, поэтому
     * тот, кто умеет найти свою запись сам, передаёт `retries: 0`.
     */
    async addComment(
        data: IBxRpaCommentAddRequest,
        options?: BitrixCallOptions,
    ) {
        return await this.repo.addComment(data, options);
    }

    /** Замена текста. Чужой комментарий правит только администратор портала. */
    async updateComment(id: number, description: string) {
        return await this.repo.updateComment({ id, fields: { description } });
    }

    /**
     * Удаление. Повтор после потерянного ответа получит отказ «записи нет»;
     * `retries: 0` передаёт тот, кто разбирает такой сбой сам.
     */
    async deleteComment(id: number, options?: BitrixCallOptions) {
        return await this.repo.deleteComment(id, options);
    }
}
