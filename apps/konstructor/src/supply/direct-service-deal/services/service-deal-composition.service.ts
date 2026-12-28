import { Injectable } from '@nestjs/common';
import { COMPLECT_VARIANT_STAGE } from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import { ComplectVariantLifecycleService } from '../../../modules/complect-variant-lifecycle';
import { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import { closeSourceVariants } from '../../init-deal/services/close-source-variants';
import { CopyComplectVariantsService } from '../../init-deal/services/copy-complect-variants.service';
import { participantVariantIds } from '../../init-supply/lib/init-supply-variants';
import type { HandoverContext, HandoverTarget } from '../lib/handover-context';

const HOW_TO_REPEAT = 'Откройте окно передачи и обновите сделку ещё раз';
const NOT_MOVED = `Варианты комплекта не перенесены в сервисную сделку. ${HOW_TO_REPEAT}`;
const NOT_REPLACED = `Состав в сервисной сделке не обновлён, остались прежние варианты. ${HOW_TO_REPEAT}`;

/**
 * Сборка конструктора в сервисной сделке: слепок сделки и варианты комплекта.
 *
 * В новую сделку варианты копируются, в существующей новые встают на место
 * прежних. Слепок едет первым: перенос вариантов правит его настройки.
 */
@Injectable()
export class ServiceDealCompositionService {
    constructor(private readonly innerDeal: InnerDealService) {}

    /** Возвращает число перенесённых вариантов комплекта. */
    async move(
        context: HandoverContext,
        target: HandoverTarget,
    ): Promise<number> {
        const participantIds = participantVariantIds(context.dto);
        const [isSnapshotCopied] = await Promise.all([
            this.copySnapshot(context, target.dealId),
            this.markSupply(context, participantIds),
        ]);
        if (target.isNew) {
            return await this.copyVariants(context, target, participantIds);
        }
        // слепок и варианты описывают один состав: без нового слепка в сделке
        // целиком остаётся прежний
        return isSnapshotCopied
            ? await this.replaceVariants(context, target, participantIds)
            : 0;
    }

    /**
     * Стадия «Поставка» ставится до переноса, как по заявке: копия приезжает
     * в сервис с ней.
     */
    private async markSupply(
        { bitrix, dto, portalModel, steps }: HandoverContext,
        participantIds: readonly number[],
    ): Promise<void> {
        await steps.run('Стадия «Поставка» вариантам не проставлена', () =>
            new ComplectVariantLifecycleService(
                bitrix,
                portalModel,
            ).markStageForward(
                dto.domain,
                participantIds,
                COMPLECT_VARIANT_STAGE.SUPPLY,
            ),
        );
    }

    private async copyVariants(
        context: HandoverContext,
        target: HandoverTarget,
        participantIds: readonly number[],
    ): Promise<number> {
        const { bitrix, dto, portalModel, sourceDealId, steps } = context;
        const variants = await steps.run(NOT_MOVED, () =>
            this.copier(context).copy(
                dto.domain,
                sourceDealId,
                target.dealId,
                dto.managerOsId,
                participantIds,
            ),
        );
        if (!variants) return 0;
        await closeSourceVariants(dto.domain, bitrix, portalModel, variants);
        return variants.copied;
    }

    private async replaceVariants(
        context: HandoverContext,
        target: HandoverTarget,
        participantIds: readonly number[],
    ): Promise<number> {
        const { bitrix, dto, portalModel, sourceDealId, steps } = context;
        const variants = await steps.run(NOT_REPLACED, () =>
            this.copier(context).replace(
                dto.domain,
                sourceDealId,
                target.dealId,
                dto.managerOsId,
                participantIds,
            ),
        );
        if (!variants) return 0;
        await closeSourceVariants(dto.domain, bitrix, portalModel, variants);
        if (variants.failure) {
            steps.warn(`${NOT_REPLACED}: ${variants.failure}`);
        }
        return variants.copied;
    }

    /** Внутри Битрикс конкретного портала, поэтому живёт один запрос. */
    private copier({
        bitrix,
        portalModel,
    }: HandoverContext): CopyComplectVariantsService {
        return new CopyComplectVariantsService(
            bitrix,
            portalModel,
            this.innerDeal,
        );
    }

    /** false — слепок не доехал, причина уже в замечаниях. */
    private async copySnapshot(
        { dto, sourceDealId, steps }: HandoverContext,
        targetDealId: number,
    ): Promise<boolean> {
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
        return Boolean(snapshot?.copied);
    }
}
