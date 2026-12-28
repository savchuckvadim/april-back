import { BitrixService } from '@/modules/bitrix';
import { PBX_SERVICE_MONTH_SMART_TYPE } from '@lib/portal-lib/pbx';
import { CallEventContext } from '../../lib/call-event.context';
import { ClientState } from '../client/client-state.reader';
import { MonthCardBuilder } from './month-card.builder';
import { MonthCardWriter } from './month-card.writer';
import { MonthReportReader } from './month-report.reader';

/**
 * Смарт «Отчёт за месяц»: пересчитывает карточки компании и её контактов.
 * Всё считается заново по истории, поэтому повтор ничего не удваивает.
 */
export class MonthReportService {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly ctx: CallEventContext,
    ) {}

    async refresh(client: ClientState): Promise<void> {
        const { portal } = this.ctx;
        const smart = portal.getSmartByType(PBX_SERVICE_MONTH_SMART_TYPE);
        // Смарт установлен не на всех порталах — тогда и считать нечего.
        if (!smart?.entityTypeId) return;

        const source = await new MonthReportReader(
            this.bitrix,
            this.ctx,
            smart,
        ).load();
        const cards = new MonthCardBuilder(this.ctx, client, source).build();
        await new MonthCardWriter(this.bitrix, portal, smart).write(
            cards,
            source.cards,
        );
    }
}
