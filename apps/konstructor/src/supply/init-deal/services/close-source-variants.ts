import { Logger } from '@nestjs/common';
import { bitrixErrorText, BitrixService } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { ComplectVariantLifecycleService } from '../../../modules/complect-variant-lifecycle';
import type { CopyComplectVariantsResult } from './copy-complect-variants.service';

const logger = new Logger('CloseSourceVariants');

/**
 * Судьба вариантов исходной сделки: уехавшие → «Успех», оставшиеся →
 * «Не состоялся».
 *
 * Место, где судьба известна: дальше исходные элементы не фигурируют. Шаг
 * best-effort — сам по себе он ничего не создаёт, поэтому его падение (нет
 * прав на смарт, выключены стадии, Битрикс отдал 500) не должно ронять
 * передачу: сделка уже создана, и повторный прогон ничего не починит, а
 * только наплодит дублей.
 */
export const closeSourceVariants = async (
    domain: string,
    bitrix: BitrixService,
    portalModel: PortalModel,
    variants: Pick<
        CopyComplectVariantsResult,
        'movedSourceIds' | 'notMovedSourceIds'
    >,
): Promise<void> => {
    if (!variants.movedSourceIds.length && !variants.notMovedSourceIds.length) {
        return;
    }
    try {
        const lifecycle = new ComplectVariantLifecycleService(
            bitrix,
            portalModel,
        );
        await lifecycle.markSuccess(domain, variants.movedSourceIds);
        await lifecycle.markRejected(domain, variants.notMovedSourceIds);
    } catch (error) {
        logger.warn(
            `${domain}: стадии вариантов не проставлены — ${bitrixErrorText(error)}`,
        );
    }
};
