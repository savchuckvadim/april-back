import { EnumColdCallForce } from '../../cold-hook-v2/dto/cold.dto';
import { buildTmcBusyNote, findTmcBusyDeals } from '../lib/tmc-cold-mode';

const TMC = { categoryId: '103', stageId: 'C103:NEW' };

const deal = (
    ID: string,
    CATEGORY_ID: string,
    STAGE_ID: string,
    ASSIGNED_BY_ID = '611',
) => ({ ID: Number(ID), CATEGORY_ID, STAGE_ID, ASSIGNED_BY_ID });

const find = (
    deals: ReturnType<typeof deal>[],
    force = EnumColdCallForce.N,
): number[] =>
    findTmcBusyDeals({
        force,
        responsibleId: 611,
        deals,
        openBaseDeals: deals.filter(item => item.CATEGORY_ID === '17'),
        tmc: TMC,
    }).map(item => item.dealId);

describe('обзвон ТМЦ: кто занят', () => {
    it.each([EnumColdCallForce.N, EnumColdCallForce.Y])(
        'открытая основная ОП мешает при force=%s, даже своя',
        force => {
            expect(find([deal('5', '17', 'C17:WARM')], force)).toEqual([5]);
        },
    );

    it('своя сделка ТМЦ на «Создан» не мешает', () => {
        expect(find([deal('5', '103', 'C103:NEW')])).toEqual([]);
    });

    it('сделка ТМЦ с поданной заявкой мешает, force=Y её забирает', () => {
        const deals = [deal('5', '103', 'C103:IN_PROGRESS')];
        expect(find(deals)).toEqual([5]);
        expect(find(deals, EnumColdCallForce.Y)).toEqual([]);
    });

    it('сделка другого сотрудника ТМЦ мешает, force=Y её забирает', () => {
        const deals = [deal('5', '103', 'C103:NEW', '700')];
        expect(find(deals)).toEqual([5]);
        expect(find(deals, EnumColdCallForce.Y)).toEqual([]);
    });

    it('сделки ХО и презентаций сами по себе не мешают', () => {
        expect(
            find([deal('5', '32', 'C32:PLAN'), deal('6', '48', 'C48:PLAN')]),
        ).toEqual([]);
    });

    it('пояснение: сделки ссылками, лишние — числом', () => {
        const note = buildTmcBusyNote({
            domain: 'd.b24.ru',
            deals: [9, 8, 7, 6, 5, 4].map(dealId => ({
                dealId,
                responsibleId: dealId === 9 ? 611 : 0,
            })),
            names: { 611: 'Иван Петров' },
        });
        expect(note).toContain('/crm/deal/details/9/');
        expect(note).toContain('Иван Петров');
        expect(note).toContain('без ответственного');
        expect(note).toContain('и ещё 1');
    });
});
