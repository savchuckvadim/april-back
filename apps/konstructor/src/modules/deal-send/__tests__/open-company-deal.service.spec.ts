import { BadGatewayException } from '@nestjs/common';
import type { BitrixService } from '@lib/bitrix';
import { DealCreateRejectedException } from '../lib/deal-create-rejected.exception';
import { OpenCompanyDealException } from '../lib/open-company-deal.exception';
import { OpenCompanyDealService } from '../services/open-company-deal.service';
import { bitrixError, lostAnswer, REQUEST_KEY } from './deal-send.fixtures';

const COMPANY_ID = '117699';
const DEAL = { ID: '777', STAGE_ID: 'C97:NEW', STAGE_SEMANTIC_ID: 'P' };
const COLLEAGUE_DEAL = { ...DEAL, ASSIGNED_BY_ID: '12' };

const setup = (deals: unknown = []) => {
    const getList = jest.fn().mockResolvedValue({ result: deals });
    const getUser = jest.fn().mockResolvedValue({
        result: [{ NAME: 'Пётр', LAST_NAME: 'Иванов' }],
    });
    const check = (companyId: string | undefined = COMPANY_ID) =>
        new OpenCompanyDealService().assertNone(
            {
                deal: { getList },
                user: { get: getUser },
            } as unknown as BitrixService,
            {
                companyId,
                categoryId: '97',
                finalStageIds: ['C97:WON', 'C97:APOLOGY'],
                requestKey: REQUEST_KEY,
            },
        );
    return { getList, getUser, check };
};

describe('OpenCompanyDealService: одна открытая сделка на компанию', () => {
    it('открытых сделок нет — создавать можно', async () => {
        const { getList, check } = setup();

        await expect(check()).resolves.toBeUndefined();
        expect(getList).toHaveBeenCalledWith(
            { COMPANY_ID, CATEGORY_ID: '97', CLOSED: 'N' },
            [
                'ID',
                'STAGE_ID',
                'STAGE_SEMANTIC_ID',
                'ORIGIN_ID',
                'ASSIGNED_BY_ID',
            ],
            { ID: 'DESC' },
        );
    });

    it('сделка без компании — Битрикс не спрашиваем', async () => {
        const { getList, check } = setup([DEAL]);

        await expect(check('')).resolves.toBeUndefined();
        expect(getList).not.toHaveBeenCalled();
    });

    it('есть открытая — отказ с её номером', async () => {
        await expect(setup([DEAL]).check()).rejects.toThrow(
            new OpenCompanyDealException(777),
        );
        // портал не прислал семантику: стадия не финальная — сделка открыта
        await expect(
            setup([{ ID: '777', STAGE_ID: 'C97:NEW' }]).check(),
        ).rejects.toThrow('№ 777');
    });

    // сделку коллеги менеджер может не видеть, и ⟳ её не откроет
    it('отказ называет, кто ведёт сделку', async () => {
        const { getUser, check } = setup([COLLEAGUE_DEAL]);

        await expect(check()).rejects.toThrow(
            '№ 777, её ведёт Иванов Пётр. Нажмите ⟳: сделка откроется, если у вас есть к ней доступ',
        );
        expect(getUser).toHaveBeenCalledWith({ ID: '12' }, [
            'NAME',
            'LAST_NAME',
        ]);
    });

    it('имя не прочиталось — отказ тот же, без имени', async () => {
        const { getUser, check } = setup([COLLEAGUE_DEAL]);
        getUser.mockRejectedValue(lostAnswer());

        await expect(check()).rejects.toThrow(
            new OpenCompanyDealException(777),
        );
    });

    it.each([
        ['на финальной стадии', { ...DEAL, STAGE_ID: 'C97:APOLOGY' }],
        ['с проигрышем по семантике', { ...DEAL, STAGE_SEMANTIC_ID: 'F' }],
    ])('сделка %s новой не мешает', async (_name, deal) => {
        await expect(setup([deal]).check()).resolves.toBeUndefined();
    });

    // ответ на создание не дошёл: сделка есть, её вернёт поиск по метке
    it('своя сделка с меткой нажатия — отказа нет', async () => {
        const { check } = setup([DEAL, { ...DEAL, ORIGIN_ID: REQUEST_KEY }]);

        await expect(check()).resolves.toBeUndefined();
    });

    it.each([
        ['Битрикс не ответил', lostAnswer()],
        ['лимит запросов', bitrixError(503, 'QUERY_LIMIT_EXCEEDED')],
    ])('%s — сбой временный: задание повторит', async (_name, reason) => {
        const { getList, check } = setup();
        getList.mockRejectedValue(reason);

        const error: unknown = await check().catch((cause: unknown) => cause);

        expect(error).toBeInstanceOf(BadGatewayException);
        expect(error).not.toBeInstanceOf(DealCreateRejectedException);
    });

    it('ответ без списка «сделок нет» не означает', async () => {
        await expect(setup(null).check()).rejects.toThrow(BadGatewayException);
    });

    it('нет прав на сделки — отказ, повторять нечего', async () => {
        const { getList, check } = setup();
        getList.mockRejectedValue(bitrixError(403, 'ACCESS_DENIED'));

        await expect(check()).rejects.toThrow(DealCreateRejectedException);
    });
});
