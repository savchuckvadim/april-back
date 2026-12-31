import { Injectable, Logger } from '@nestjs/common';
import { bitrixErrorText, EBXEntity, type BitrixService } from '@lib/bitrix';
import {
    crmCardUrl,
    toTimelineCommentDirect,
} from '@lib/bitrix/consts/timeline.consts';
import { InitSupplyFlow, type InitSupplyDto } from '../../dto/init-supply.dto';
import {
    buildDiskCommentLine,
    buildDiskTimelineEntry,
} from '../../lib/init-supply-disk';
import type { InitSupplyDiskResult } from '../disk/init-supply-disk.service';
import { InitSupplyTimelineCommentService } from './init-supply-timeline-comment.service';
import { RpaTimelineSyncService } from './rpa-timeline-sync.service';

export interface SupplyTimelinesRun {
    dto: InitSupplyDto;
    bitrix: BitrixService;
    rpaTypeId: number;
    rpaId: number;
    disk: InitSupplyDiskResult;
}

const flowTitleOf = ({ flow }: InitSupplyDto): string =>
    flow === InitSupplyFlow.SUPPLY ? 'Поставка' : 'Перезаключение';

const rpaCardUrl = ({ dto, rpaTypeId, rpaId }: SupplyTimelinesRun): string =>
    `https://${dto.domain}/rpa/item/${rpaTypeId}/${rpaId}/`;

/**
 * Записи после создания или обновления заявки: состав и папка Диска в ленте
 * заявки, ссылка на заявку в ленте сделки. Заявка к этому моменту уже есть,
 * поэтому сбой записи её не роняет: причины уходят в ответ.
 */
@Injectable()
export class SupplyTimelinesService {
    private readonly logger = new Logger(SupplyTimelinesService.name);

    constructor(
        private readonly entries: InitSupplyTimelineCommentService,
        private readonly rpaTimeline: RpaTimelineSyncService,
    ) {}

    /** Возвращает, что записать не удалось; всё на месте — пустой список. */
    async write(run: SupplyTimelinesRun): Promise<string[]> {
        const warnings = [
            await this.writeRpaTimeline(run),
            await this.writeDealTimeline(run),
        ].filter((warning): warning is string => warning !== null);
        for (const warning of warnings) {
            this.logger.warn(
                `${run.dto.domain}, заявка ${run.rpaTypeId}:${run.rpaId}: ${warning}`,
            );
        }
        return warnings;
    }

    /** Ссылка на папку Диска сверху, под ней состав. */
    private async writeRpaTimeline(
        run: SupplyTimelinesRun,
    ): Promise<string | null> {
        const { dto, bitrix, rpaTypeId, rpaId, disk } = run;
        try {
            const composition = await this.entries.getTimelineEntries(
                dto,
                flowTitleOf(dto),
            );
            return await this.rpaTimeline.sync(
                bitrix,
                {
                    typeId: rpaTypeId,
                    itemId: rpaId,
                    cardUrl: dto.dealId
                        ? crmCardUrl(dto.domain, 'deal', dto.dealId)
                        : rpaCardUrl(run),
                    isNew: !dto.rpa_id,
                },
                disk.folderUrl
                    ? [
                          buildDiskTimelineEntry(
                              dto.flow,
                              disk.folderUrl,
                              disk.fileNames,
                          ),
                          ...composition,
                      ]
                    : composition,
            );
        } catch (error) {
            return `Состав не записан в ленту заявки: ${bitrixErrorText(error)}`;
        }
    }

    private async writeDealTimeline(
        run: SupplyTimelinesRun,
    ): Promise<string | null> {
        const { dto, bitrix, disk } = run;
        if (!dto.dealId) return null;
        try {
            await bitrix.timeline.addTimelineComment({
                ENTITY_ID: Number(dto.dealId),
                ENTITY_TYPE: EBXEntity.DEAL,
                COMMENT: toTimelineCommentDirect([
                    `📝 <a href="${rpaCardUrl(run)}"  target="_blank">${flowTitleOf(dto)}</a>`,
                    disk.folderUrl ? buildDiskCommentLine(disk.folderUrl) : '',
                ]),
                AUTHOR_ID: String(dto.userId),
            });
            return null;
        } catch (error) {
            return `Ссылка на заявку не добавлена в ленту сделки: ${bitrixErrorText(error)}`;
        }
    }
}
