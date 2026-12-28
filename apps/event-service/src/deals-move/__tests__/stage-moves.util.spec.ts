import { IBXDeal } from '@/modules/bitrix';
import { PortalDealServiceStageCodeEnum as Stage } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { BitrixDateTime, ETimeZone } from '@lib/shared/lib/date';
import {
    CONTRACT,
    stageId,
} from '../../service-deals/__tests__/helpers/service-funnel.fixture';
import {
    daysUntilContractEnd,
    planStageMoves,
    SCHEDULED_STAGES,
} from '../lib/stage-moves.util';

const at = (iso: string, zone = ETimeZone.EUROPE_MOSCOW): BitrixDateTime =>
    BitrixDateTime.fromInstant(new Date(iso), zone);

describe('дней до конца договора', () => {
    const END = '2027-01-15T03:00:00+03:00';

    it('не зависит от времени запуска', () => {
        expect(daysUntilContractEnd(END, at('2027-01-01T00:05:00+03:00'))).toBe(
            14,
        );
        expect(daysUntilContractEnd(END, at('2027-01-01T23:55:00+03:00'))).toBe(
            14,
        );
    });

    it('день — по часовому поясу портала', () => {
        // В Москве ещё 1 января, в Иркутске уже 2-е.
        const now = '2027-01-01T21:00:00+03:00';
        expect(daysUntilContractEnd(END, at(now))).toBe(14);
        expect(daysUntilContractEnd(END, at(now, ETimeZone.ASIA_IRKUTSK))).toBe(
            13,
        );
    });

    it('договор закончился — отрицательное число, даты нет — null', () => {
        const now = at('2027-01-20T12:00:00+03:00');
        expect(daysUntilContractEnd(END, now)).toBe(-5);
        expect(daysUntilContractEnd('15.01.2027', now)).toBe(-5);
        for (const empty of ['', null, undefined, 'не дата']) {
            expect(daysUntilContractEnd(empty, now)).toBeNull();
        }
    });
});

describe('какие сделки перенести', () => {
    const deal = (ID: number, stage: Stage, end: string): IBXDeal =>
        ({
            ID,
            STAGE_ID: stageId(stage),
            [CONTRACT.end]: end,
        }) as unknown as IBXDeal;
    const plan = (deals: IBXDeal[]) =>
        planStageMoves(deals, {
            contractEndField: CONTRACT.end,
            stageIds: new Map(
                SCHEDULED_STAGES.map(stage => [stage, stageId(stage)]),
            ),
            today: at('2027-01-01T12:00:00+03:00'),
        });

    it('стадия — по сроку; кто уже на месте, не трогаем', () => {
        expect(
            plan([
                deal(1, Stage.new, '2027-01-10T03:00:00+03:00'),
                deal(2, Stage.in_work, '2027-06-01T03:00:00+03:00'),
                deal(3, Stage.reg_one, '2027-01-25T03:00:00+03:00'),
                deal(4, Stage.reg_two_weeks, '2028-01-10T03:00:00+03:00'),
            ]),
        ).toEqual([
            {
                dealId: 1,
                stage: Stage.reg_two_weeks,
                stageId: 'C18:MONEY_AWAIT',
            },
            { dealId: 2, stage: Stage.reg_six, stageId: 'C18:PRESENTATION' },
            { dealId: 4, stage: Stage.in_work, stageId: 'C18:WARM' },
        ]);
    });

    it('без даты окончания сделка остаётся где была', () => {
        expect(plan([deal(1, Stage.new, '')])).toEqual([]);
    });
});
