import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { BitrixEntityType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { toTimelineComment } from '@lib/bitrix/consts/timeline.consts';
import { getErrorDetails } from '@/shared';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import {
    PozvonNoticeItem,
    pozvonOwnerLosses,
    pozvonPushMessage,
    pozvonTimelineLines,
} from '../lib/pozvon-notice';
import { PozvonVerifiedWriter } from './pozvon-verified.writer';

/**
 * След прозвона для людей: запись в ленту клиента (что закрыто) и
 * уведомление тем, чью работу прозвон забрал (решение владельца
 * 24.12.2026 — как в холодном обзвоне с `force`).
 *
 * Идёт ПОСЛЕ записи работы и ничего не роняет: источник истины — сделки и
 * поля следа, а непришедшее уведомление не повод повторять запуск робота.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonNoticeWriter {
    private readonly logger = new Logger(PozvonNoticeWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly domain: string,
    ) {}

    async notify(
        items: readonly PozvonNoticeItem[],
        botUserIds: readonly number[],
    ): Promise<void> {
        await this.writeTimeline(items);
        await this.pushOwners(items, botUserIds);
    }

    private async writeTimeline(
        items: readonly PozvonNoticeItem[],
    ): Promise<void> {
        const buffer = new SalesBatchGroupBuffer(this.bitrix);
        try {
            for (const item of items) {
                const lines = pozvonTimelineLines(this.domain, item);
                const dealId =
                    item.dealId || Number(item.baseDeal?.dealId ?? 0);
                const entityId = item.companyId || dealId;
                if (!lines.length || !entityId) continue;
                buffer.queue(() => {
                    this.bitrix.batch.timeline.addTimelineComment(
                        `pozvon_timeline_${item.companyId ? 'co' : 'd'}_${entityId}`,
                        {
                            ENTITY_TYPE: item.companyId
                                ? BitrixEntityType.COMPANY
                                : BitrixEntityType.DEAL,
                            ENTITY_ID: entityId,
                            COMMENT: toTimelineComment(lines),
                        },
                    );
                });
                await buffer.endGroup();
            }
            await buffer.flush();
        } catch (error) {
            this.warn('записи в ленту не ушли', error);
        }
    }

    /**
     * `im.notify` не батчится — по вызову на сотрудника. Сбой по одному
     * остальным не мешает.
     */
    private async pushOwners(
        items: readonly PozvonNoticeItem[],
        botUserIds: readonly number[],
    ): Promise<void> {
        const losses = pozvonOwnerLosses(items, botUserIds);
        if (!losses.length) return;
        const titles = await this.companyTitles(
            losses.flatMap(loss =>
                loss.clients.map(client => client.companyId),
            ),
        );
        for (const loss of losses) {
            try {
                await this.bitrix.imNotify.systemAdd({
                    USER_ID: loss.userId,
                    MESSAGE: pozvonPushMessage(this.domain, loss, titles),
                });
            } catch (error) {
                this.warn(
                    `уведомление сотруднику ${loss.userId} не доставлено`,
                    error,
                );
            }
        }
    }

    /** Названия компаний: в уведомлении человек узнаёт клиента по имени. */
    private async companyTitles(
        companyIds: readonly number[],
    ): Promise<Map<number, string>> {
        const ids = [...new Set(companyIds.filter(id => id > 0))];
        const rows = ids.length
            ? await new PozvonVerifiedWriter(this.bitrix, this.domain).read(
                  'company',
                  ids,
                  ['TITLE'],
              )
            : null;
        const titles = new Map<number, string>();
        for (const [id, row] of rows ?? []) {
            if (typeof row.TITLE === 'string') titles.set(id, row.TITLE.trim());
        }
        return titles;
    }

    private warn(text: string, error: unknown): void {
        this.logger.warn(
            `[pozvon][уведомления] ${this.domain}: ${text} (${getErrorDetails(error).message})`,
            { domain: this.domain },
        );
    }
}
