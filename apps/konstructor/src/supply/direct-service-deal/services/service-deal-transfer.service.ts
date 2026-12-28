import { Injectable } from '@nestjs/common';
import { IBXDeal } from '@lib/bitrix';
import { SalesDocumentFlowService } from '../../../modules/sales-document-flow/services/sales-document-flow.service';
import { CopyProductRowsService } from '../../init-deal/services/copy-product-rows.service';
import { buildSupplySalesFlow } from '../../init-supply/lib/supply-sales-flow';
import { InitSupplyContactsService } from '../../init-supply/services/contacts/init-supply-contacts.service';
import { InitSupplyDealFileFieldsService } from '../../init-supply/services/file/init-supply-deal-file-fields.service';
import { buildArmDealValues } from '../lib/arm-deal-values';
import type { HandoverContext, HandoverTarget } from '../lib/handover-context';
import { HandoverCommentsService } from './handover-comments.service';
import { ServiceDealCompositionService } from './service-deal-composition.service';
import { ServiceDealFilesService } from './service-deal-files.service';

/**
 * Всё, что едет следом за записанной сервисной сделкой: товары, файлы, сборка
 * конструктора с вариантами, ответственные, документы и записи в лентах.
 *
 * Независимые шаги идут параллельно: менеджер ждёт ответа в окне. Сбой шага
 * сделку не отменяет, причина попадает в `warnings` ответа.
 */
@Injectable()
export class ServiceDealTransferService {
    constructor(
        private readonly composition: ServiceDealCompositionService,
        private readonly contacts: InitSupplyContactsService,
        private readonly files: ServiceDealFilesService,
        private readonly sourceFiles: InitSupplyDealFileFieldsService,
        private readonly comments: HandoverCommentsService,
        private readonly salesFlow: SalesDocumentFlowService,
    ) {}

    /** Возвращает число перенесённых вариантов комплекта. */
    async run(
        context: HandoverContext,
        target: HandoverTarget,
    ): Promise<number> {
        const [variantsCopied] = await Promise.all([
            this.composition.move(context, target),
            this.fillServiceDeal(context, target),
            this.assignClient(context),
            this.updateSourceDeal(context),
            this.comments.write(context, target),
        ]);
        // событие ставится в очередь и само не бросает исключений
        await this.salesFlow.publish({
            ...buildSupplySalesFlow(context.dto),
            eventId: context.dto.operationId,
        });
        return variantsCopied;
    }

    /** Записи в одну сделку идут по очереди: параллельные затирали бы друг друга. */
    private async fillServiceDeal(
        context: HandoverContext,
        target: HandoverTarget,
    ): Promise<void> {
        const { bitrix, dto, portalModel, sourceDealId, steps } = context;
        await steps.run('Товары не скопированы в сервисную сделку', () =>
            new CopyProductRowsService(
                sourceDealId,
                target.dealId,
                bitrix,
            ).copyProductFromDealToDeal(),
        );
        await this.files.upload({
            dto,
            bitrix,
            portalModel,
            serviceDealId: target.dealId,
            steps,
        });
        // у новой сделки контакты записаны вместе с полями
        if (target.action === 'updated') {
            const { warnings } = await this.contacts.sync(
                { ...dto, dealId: target.dealId },
                bitrix,
            );
            warnings.forEach(text => steps.note(`Контакты: ${text}`));
        }
    }

    private async assignClient(context: HandoverContext): Promise<void> {
        const { companyId, contactIds, dto, registrationList } = context;
        await context.steps.run(
            'Компания и контакты не полностью переданы менеджеру ОС',
            () =>
                context.supplyFlow.assignToServiceManager({
                    managerOsId: dto.managerOsId,
                    companyId: companyId ?? 0,
                    registrationList: registrationList || null,
                    contactIds: [...contactIds],
                }),
        );
    }

    /** Файлы, приложенные в форме, и id комплектов остаются и в сделке продажи. */
    private async updateSourceDeal(context: HandoverContext): Promise<void> {
        const { armIds, bitrix, dto, portalModel, sourceDealId, steps } =
            context;
        const arm = buildArmDealValues(context);
        if (armIds.length && !arm.complectFieldId) {
            steps.warn(
                'На портале нет поля сделки «ID комплекта в АРМ»: id записаны только в ленты сделок',
            );
        }
        const values = {
            ...this.sourceFiles.get(dto, portalModel),
            ...arm.complect,
        };
        if (!Object.keys(values).length) return;
        await steps.run(
            'Файлы и id комплектов не записаны в исходную сделку',
            () =>
                bitrix.deal.update(
                    sourceDealId,
                    // fileData не описан в IBXDeal: там только скаляры
                    values as unknown as Partial<IBXDeal>,
                ),
        );
    }
}
