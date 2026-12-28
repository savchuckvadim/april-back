import { Injectable } from '@nestjs/common';
import { IBXDeal } from '@lib/bitrix';
import { COMPLECT_VARIANT_STAGE } from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import { ComplectVariantLifecycleService } from '../../../modules/complect-variant-lifecycle';
import { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import { SalesDocumentFlowService } from '../../../modules/sales-document-flow/services/sales-document-flow.service';
import { closeSourceVariants } from '../../init-deal/services/close-source-variants';
import { CopyComplectVariantsService } from '../../init-deal/services/copy-complect-variants.service';
import { CopyProductRowsService } from '../../init-deal/services/copy-product-rows.service';
import { participantVariantIds } from '../../init-supply/lib/init-supply-variants';
import { buildSupplySalesFlow } from '../../init-supply/lib/supply-sales-flow';
import { InitSupplyContactsService } from '../../init-supply/services/contacts/init-supply-contacts.service';
import { InitSupplyDealFileFieldsService } from '../../init-supply/services/file/init-supply-deal-file-fields.service';
import { buildArmDealValues } from '../lib/arm-deal-values';
import type { HandoverContext, HandoverTarget } from '../lib/handover-context';
import { HandoverCommentsService } from './handover-comments.service';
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
        private readonly innerDeal: InnerDealService,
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
            this.moveComposition(context, target),
            this.fillServiceDeal(context, target),
            this.assignClient(context),
            this.updateSourceDeal(context),
            this.comments.write(context, target),
        ]);
        // событие ставится в очередь и само не бросает исключений
        await this.salesFlow.publish({
            ...buildSupplySalesFlow(context.dto),
            companyId: context.companyId ?? context.dto.companyId,
            eventId: context.dto.operationId,
        });
        return variantsCopied;
    }

    /**
     * Слепок сделки, затем варианты: их перенос правит настройки слепка.
     * Стадию «Поставка» участники получают до переноса, как по заявке: копия
     * приезжает в сервис с ней.
     */
    private async moveComposition(
        context: HandoverContext,
        target: HandoverTarget,
    ): Promise<number> {
        const { bitrix, dto, portalModel, sourceDealId, steps } = context;
        const participantIds = participantVariantIds(dto);
        await Promise.all([
            this.copySnapshot(context, target.dealId),
            steps.run('Стадия «Поставка» вариантам не проставлена', () =>
                new ComplectVariantLifecycleService(
                    bitrix,
                    portalModel,
                ).markStageForward(
                    dto.domain,
                    participantIds,
                    COMPLECT_VARIANT_STAGE.SUPPLY,
                ),
            ),
        ]);

        const variants = await steps.run(
            'Варианты комплекта не перенесены в сервисную сделку',
            () =>
                new CopyComplectVariantsService(
                    bitrix,
                    portalModel,
                    this.innerDeal,
                ).copy(
                    dto.domain,
                    sourceDealId,
                    target.dealId,
                    dto.managerOsId,
                    {
                        participantIds,
                        replaceExisting: !target.isNew,
                    },
                ),
        );
        if (!variants) return 0;
        await closeSourceVariants(dto.domain, bitrix, portalModel, variants);
        return variants.copied;
    }

    private async copySnapshot(
        { dto, sourceDealId, steps }: HandoverContext,
        targetDealId: number,
    ): Promise<void> {
        const snapshot = await steps.run(
            'Сборка конструктора не скопирована в сервисную сделку',
            () =>
                this.innerDeal.copySnapshot({
                    domain: dto.domain,
                    source: {
                        kind: 'deal',
                        dealId: sourceDealId,
                        serviceSmartId: null,
                    },
                    targetDealId,
                    userId: dto.managerOsId,
                    department: 'service',
                    force: true,
                }),
        );
        if (snapshot && !snapshot.copied) {
            steps.warn(
                'У исходной сделки нет сохранённой сборки: конструктор в сервисной сделке откроется пустым',
            );
        }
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
        const arm = buildArmDealValues(armIds, '', portalModel);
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
