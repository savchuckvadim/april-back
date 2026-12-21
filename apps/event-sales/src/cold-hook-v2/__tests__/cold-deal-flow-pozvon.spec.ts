import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { SalesBatchGroupBuffer } from '../../shared/batch';
import { ColdDealFlowService } from '../services/enities/deal/cold-deal.flow.service';
import { IColdCallEventData } from '../services/enities/entity/cold-call-bx-entity.flow.service';
import { ColdOwner } from '../services/enities/cold-owner.type';
import { EMPTY_COLD_NEW_DEAL_CLIENT } from '../lib/cold-new-deal-client';
import { COLD_FLOW_DEFAULT_OPTIONS } from '../lib/cold-flow-options';

/**
 * Шов режима прозвона в записи сделок: стадия приходит ГОТОВЫМ адресом из
 * настройки портала и подменяет «Холодные» из слепка.
 *
 * Зачем тест: стадии «Прозвон» нет в каноне portal-lib (код сгенерировал
 * Битрикс), поэтому обычный путь «код → слепок → bitrixId» её не находит.
 * Если подмена сломается, сделка молча уедет в «Холодные» — и робот
 * автодозвона не запустится, а владелец увидит это только по тишине.
 */

const POZVON_STAGE = 'C97:UC_YJOC8K';

const deadline = {
    toCrmDateTime: () => '2026-12-21T10:00:00+03:00',
    toFutureTaskDeadline: () => '2026-12-21 10:00:00',
    debug: () => ({ source: 'test' }),
};

const eventData = (): IColdCallEventData =>
    ({
        name: 'Холодный обзвон',
        deadline,
        responsibleId: 643,
        xoCreated: deadline,
        companyId: 0,
    }) as unknown as IColdCallEventData;

/** Слепок портала: «Холодные» есть, стадий прозвона — нет (как на gsr). */
const portalModel = (): PortalModel =>
    ({
        deals: [{ categories: [] }],
        getDealCategoryByCode: () => undefined,
        getEntityFieldByCode: () => undefined,
        getDealStageByCode: () => undefined,
        getTimezone: () => 'Europe/Moscow',
    }) as unknown as PortalModel;

/** Поля, с которыми батч зовёт `deal.update`: ключ команды, id, payload. */
type DealUpdateCall = [string, number, Record<string, unknown>];

const makeService = () => {
    const update = jest.fn<void, DealUpdateCall>();
    const add = jest.fn<void, [string, Record<string, unknown>]>();
    const bitrix = {
        batch: { deal: { update, add } },
    } as unknown as BitrixService;
    const buffer = {
        queue: jest.fn((fn: () => unknown) => fn()),
    } as unknown as SalesBatchGroupBuffer;
    const service = new ColdDealFlowService(bitrix, portalModel(), true);
    // Слепок пуст, поэтому «Холодные» не находятся — ровно состояние, при
    // котором режим прозвона обязан двигать сделку по адресу из настройки.
    return { service, update, add, buffer };
};

const owner: ColdOwner = { kind: 'company', companyId: 7 } as ColdOwner;
const baseDeal = { ID: 224707 } as unknown as IBXDeal;

/** Payload обновления основной сделки из вызовов батча. */
const baseDealPayload = (
    update: jest.Mock<void, DealUpdateCall>,
): Record<string, unknown> => {
    const call = update.mock.calls.find(item =>
        String(item[0]).startsWith('update_base_deal_'),
    );
    return call ? call[2] : {};
};

describe('ColdDealFlowService — режим прозвона', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('ведёт основную в стадию из настройки, а не в «Холодные»', () => {
        const { service, update, buffer } = makeService();

        service.flow(
            eventData(),
            owner,
            baseDeal,
            buffer,
            EMPTY_COLD_NEW_DEAL_CLIENT,
            {
                ...COLD_FLOW_DEFAULT_OPTIONS,
                baseStageTarget: { categoryId: '97', stageId: POZVON_STAGE },
            },
        );

        const fields = baseDealPayload(update);
        expect(fields.STAGE_ID).toBe(POZVON_STAGE);
        expect(fields.CATEGORY_ID).toBe('97');
    });

    it('дописывает след прозвона в основную', () => {
        const { service, update, buffer } = makeService();

        service.flow(
            eventData(),
            owner,
            baseDeal,
            buffer,
            EMPTY_COLD_NEW_DEAL_CLIENT,
            {
                ...COLD_FLOW_DEFAULT_OPTIONS,
                baseStageTarget: { categoryId: '97', stageId: POZVON_STAGE },
                baseDealExtraFields: {
                    UF_CRM_POZVON_AT: '2026-12-21T10:00:00+03:00',
                    UF_CRM_POZVON_N: 3,
                } as unknown as Partial<IBXDeal>,
            },
        );

        const fields = baseDealPayload(update);
        expect(fields.UF_CRM_POZVON_AT).toBe('2026-12-21T10:00:00+03:00');
        expect(fields.UF_CRM_POZVON_N).toBe(3);
    });

    it('без режима прозвона стадию из слепка не выдумывает', () => {
        const { service, update, buffer } = makeService();

        service.flow(
            eventData(),
            owner,
            baseDeal,
            buffer,
            EMPTY_COLD_NEW_DEAL_CLIENT,
            COLD_FLOW_DEFAULT_OPTIONS,
        );

        const fields = baseDealPayload(update);
        // Слепок пуст: стадии нет — сделка остаётся где была, но
        // ответственный всё равно меняется (адресный ХО).
        expect(fields.STAGE_ID).toBeUndefined();
        expect(fields.ASSIGNED_BY_ID).toBe('643');
    });
});
