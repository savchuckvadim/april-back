import dayjs from 'dayjs';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixEntityType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { EnumColdCallEntityType } from '../../cold-hook-v2/dto/cold.dto';
import { ColdTarget } from '../../cold-hook-v2/services/target/cold-target.types';
import { ColdStartTimelineV2Service } from '../../cold-hook-v2/services/timeline/cold-start-timeline.service';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { TmcColdEntity, tmcColdDoneFields } from '../lib/tmc-cold-fields';

/** Карточка, с которой запустили обзвон, — на ней отметки и пояснения. */
export const tmcColdEntry = (
    target: ColdTarget,
): {
    entity: TmcColdEntity;
    id: number;
    row: Record<string, unknown> | null;
} => {
    const isCompany = target.hook.entityType === EnumColdCallEntityType.COMPANY;
    return {
        entity: isCompany ? 'company' : 'deal',
        id: Number(target.hook.entityId),
        row: (isCompany ? target.company : target.entryDeal) as Record<
            string,
            unknown
        > | null,
    };
};

/** Записи в карточку запуска: пояснение и отметка «отправлен». */
export class TmcColdCardWriter {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly timeline: ColdStartTimelineV2Service,
    ) {}

    /** Пояснение, почему обзвон не поставлен, — туда, где его запускали. */
    queueNote(
        target: ColdTarget,
        comment: string,
        buffer: SalesBatchGroupBuffer,
    ): void {
        const { entity, id } = tmcColdEntry(target);
        const entityType =
            entity === 'company'
                ? BitrixEntityType.COMPANY
                : BitrixEntityType.DEAL;
        this.timeline.queue(
            target.hookKey,
            [{ entityType, entityId: id, comment }],
            buffer,
        );
    }

    /**
     * «Отправлен» ставится на любом исходе: запуск отработал и сказал итог,
     * досылка дала бы то же самое.
     */
    queueDone(target: ColdTarget, buffer: SalesBatchGroupBuffer): void {
        const { entity, id } = tmcColdEntry(target);
        const stamp = dayjs()
            .tz(this.portal.getTimezone())
            .format('DD.MM.YYYY HH:mm:ss');
        const fields = tmcColdDoneFields(this.portal, entity, stamp);
        if (!Object.keys(fields).length) return;
        const cmd = `xo_tmc_sent_${target.hookKey}`;
        buffer.queue(() =>
            entity === 'company'
                ? this.bitrix.batch.company.update(cmd, id, fields)
                : this.bitrix.batch.deal.update(cmd, id, fields),
        );
    }
}
