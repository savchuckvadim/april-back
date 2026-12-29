import { BitrixService } from '@/modules/bitrix';
import { PBX_SERVICE_MONTH_SMART_NAME } from '@lib/portal-lib/pbx';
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

    /** @returns строка сводки: без неё пропуск карточек никто бы не заметил. */
    async refresh(client: ClientState): Promise<string> {
        const { portal } = this.ctx;
        const smart = portal.getSmartByName(PBX_SERVICE_MONTH_SMART_NAME);
        // Смарт установлен не на всех порталах — тогда и считать нечего.
        if (!smart?.entityTypeId) {
            return '📊 «Отчёт за месяц» на портале не найден — карточек нет';
        }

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
        return `📊 «Отчёт за месяц»: записано карточек — ${cards.length}`;
    }
}
