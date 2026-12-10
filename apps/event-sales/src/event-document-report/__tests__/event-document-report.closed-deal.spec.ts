import { Logger } from '@nestjs/common';
import { SALES_DOCUMENT_KIND } from '@lib/queue';
import type { PbxDealSalesBaseStageCode } from '@lib/portal-lib/pbx-domain/portal-deal/sales/base/const/pbx-deal-sales-base-stages.const';
import { EventDocumentInitService } from '../services/init/event-document-init.service';
import { EventDocumentReportUseCase } from '../use-cases/event-document-report.use-case';
import {
    BASE_CATEGORY_BITRIX_ID,
    DOCUMENT_BASE_DEAL_ID,
    DOCUMENT_COMPANY_ID,
    baseStageId,
    kpiEventTypeItemId,
    kpiIblockId,
    listFieldKey,
    makeEvent,
    makeFakeBitrix,
    makeFakePortal,
    makeSalesLists,
} from './event-document.fixtures';

/**
 * Поставка из конструктора по ЗАКРЫТОЙ основной сделке (решение владельца
 * 09.12.2026): стадию не трогаем, новую сделку не создаём, запись KPI
 * «Поставка» пишем — иначе «поставок в месяце» не посчитать.
 *
 * Фейковый Битрикс умеет только читать и обновлять сделки: попытка создать
 * сделку (`deal.add`) уронила бы поток — тест это и закрепляет.
 */
const CLOSED_STAGES: PbxDealSalesBaseStageCode[] = [
    'sales_success',
    'sales_fail',
];

/** bitrixId действия «состоялось» на фейковом списке KPI (act_send, done). */
const DONE_ACTION_ITEM_ID = 2;

const harnessOn = (stage: PbxDealSalesBaseStageCode) => {
    const fake = makeFakeBitrix([
        {
            get_company: { ID: String(DOCUMENT_COMPANY_ID) },
            get_base_deal: {
                ID: String(DOCUMENT_BASE_DEAL_ID),
                CATEGORY_ID: BASE_CATEGORY_BITRIX_ID,
                STAGE_ID: baseStageId(stage),
            },
        },
    ]);
    const portal = makeFakePortal({ lists: makeSalesLists() });
    const init = jest
        .fn()
        .mockResolvedValue({ bitrix: fake.bitrix, PortalModel: portal });
    const useCase = new EventDocumentReportUseCase(
        { init } as never,
        new EventDocumentInitService(),
    );
    return { useCase, ...fake };
};

describe('EventDocumentReportUseCase — поставка по закрытой сделке', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'debug').mockImplementation(
            () => undefined,
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it.each(CLOSED_STAGES)(
        'сделка на %s: стадия не меняется, новой сделки нет, запись KPI «Поставка» есть',
        async stage => {
            const harness = harnessOn(stage);

            await harness.useCase.execute(
                makeEvent({ kinds: [SALES_DOCUMENT_KIND.supply] }),
            );

            // Читается только та сделка, по которой сформирован документ.
            expect(harness.dealGets).toEqual([
                { cmd: 'get_base_deal', id: DOCUMENT_BASE_DEAL_ID },
            ]);
            // Обновляется только она же и без стадии.
            for (const update of harness.dealUpdates) {
                expect(update.id).toBe(DOCUMENT_BASE_DEAL_ID);
                expect(update.fields).not.toHaveProperty('STAGE_ID');
            }
            const kpi = harness.listAdds.filter(
                add => add.dto.IBLOCK_ID === kpiIblockId('kpi'),
            );
            expect(kpi).toHaveLength(1);
            expect(kpi[0].dto.FIELDS[listFieldKey('kpi', 'event_type')]).toBe(
                kpiEventTypeItemId('ev_supply'),
            );
            expect(kpi[0].dto.FIELDS[listFieldKey('kpi', 'event_action')]).toBe(
                DONE_ACTION_ITEM_ID,
            );
        },
    );
});
