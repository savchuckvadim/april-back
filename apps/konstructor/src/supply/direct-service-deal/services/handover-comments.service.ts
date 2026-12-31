import { Injectable } from '@nestjs/common';
import { EBXEntity } from '@lib/bitrix';
import { InitSupplyDiskService } from '../../init-supply/services/disk/init-supply-disk.service';
import { InitSupplyTimelineCommentService } from '../../init-supply/services/rpa-timeline-comment/init-supply-timeline-comment.service';
import {
    buildHandoverComment,
    toDealTimelinePage,
} from '../lib/handover-comments';
import type { HandoverContext, HandoverTarget } from '../lib/handover-context';

/** Заголовок страниц состава, тот же, что в заявке RPA. */
const PAGE_TITLE = 'Поставка';

/** Автор записи, если пользователь неизвестен: так же пишет робот. */
const ROBOT_AUTHOR_ID = 1;

/**
 * Документы на Диск и записи в ленты обеих сделок. В пути через RPA эти же
 * страницы (клиент, комплект, договор, сумма) лежат в карточке заявки;
 * заявки нет, поэтому менеджер ОС читает их в своей сделке.
 */
@Injectable()
export class HandoverCommentsService {
    constructor(
        private readonly disk: InitSupplyDiskService,
        private readonly pages: InitSupplyTimelineCommentService,
    ) {}

    async write(
        context: HandoverContext,
        target: HandoverTarget,
    ): Promise<void> {
        const folderUrl = await this.saveDocuments(context, target.dealId);
        await Promise.all([
            this.describeServiceDeal(context, target, folderUrl),
            this.comment(
                context,
                context.sourceDealId,
                'Ссылка на сервисную сделку не добавлена в ленту исходной сделки',
                this.header(context, {
                    title:
                        target.action === 'created'
                            ? 'Клиент передан в отдел сервиса'
                            : 'Сервисная сделка обновлена',
                    dealLabel: 'Сервисная сделка',
                    dealId: target.dealId,
                    folderUrl,
                }),
            ),
        ]);
    }

    /** Отчёт, договор и счёт в папке исходной сделки; не легли — null. */
    private async saveDocuments(
        { dto, sourceDealId, steps }: HandoverContext,
        serviceDealId: number,
    ): Promise<string | null> {
        const saved = await steps.run('Документы не загружены на Диск', () =>
            this.disk.save({
                dto: { ...dto, dealId: sourceDealId },
                subfolder: `Поставка в сделку ${serviceDealId}`,
            }),
        );
        if (saved?.warning) steps.note(saved.warning);
        return saved?.folderUrl ?? null;
    }

    /**
     * Состав по записям, сверху запись о передаче. Лента показывает новые
     * записи первыми, поэтому пишутся они с последней.
     */
    private async describeServiceDeal(
        context: HandoverContext,
        target: HandoverTarget,
        folderUrl: string | null,
    ): Promise<void> {
        const { dto, sourceDealId, steps } = context;
        const failure =
            'Описание поставки не добавлено в ленту сервисной сделки';
        const pages = await steps.run(failure, () =>
            this.pages.getTimelineEntries(
                // рег. лист и id комплектов стоят в записи о передаче
                { ...dto, clientArmId: '', complectArmIds: [] },
                PAGE_TITLE,
            ),
        );
        for (const page of [...(pages ?? [])].reverse()) {
            await this.comment(
                context,
                target.dealId,
                failure,
                toDealTimelinePage(page.title, page.description),
            );
        }
        await this.comment(
            context,
            target.dealId,
            failure,
            this.header(context, {
                title: 'Передано из отдела продаж',
                dealLabel: 'Сделка продажи',
                dealId: sourceDealId,
                folderUrl,
            }),
        );
    }

    private header(
        context: HandoverContext,
        input: {
            title: string;
            dealLabel: string;
            dealId: number;
            folderUrl: string | null;
        },
    ): string {
        return buildHandoverComment({
            ...input,
            domain: context.dto.domain,
            dealTitle: context.sourceDeal.TITLE,
            registrationList: context.registrationList,
            armIds: context.armIds,
        });
    }

    private async comment(
        { bitrix, dto, steps }: HandoverContext,
        dealId: number,
        failure: string,
        text: string,
    ): Promise<void> {
        await steps.run(failure, () =>
            bitrix.timeline.addTimelineComment(
                {
                    ENTITY_ID: dealId,
                    ENTITY_TYPE: EBXEntity.DEAL,
                    COMMENT: text,
                    AUTHOR_ID: String(dto.userId || ROBOT_AUTHOR_ID),
                },
                { retries: 0 },
            ),
        );
    }
}
