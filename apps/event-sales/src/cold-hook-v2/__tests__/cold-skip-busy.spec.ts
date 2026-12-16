import { IBXDeal } from '@/modules/bitrix';
import { EnumColdCallSkipBusy } from '../dto/cold.dto';
import {
    buildColdSkipBusyNote,
    findBusyBaseDeals,
    isSkipBusyColdCall,
} from '../lib/cold-skip-busy';

/**
 * Обход занятых клиентов (`skipBusy=Y`, владелец 16.12.2026): клиент с
 * открытой основной сделкой пропускается целиком. Без флага режима нет.
 */
const deal = (
    ID: number,
    ASSIGNED_BY_ID: string,
    CLOSED: IBXDeal['CLOSED'] = 'N',
): Pick<IBXDeal, 'ID' | 'ASSIGNED_BY_ID' | 'CLOSED'> => ({
    ID,
    ASSIGNED_BY_ID,
    CLOSED,
});

const ON = { skipBusy: EnumColdCallSkipBusy.Y };

describe('isSkipBusyColdCall', () => {
    it('включается только явным Y', () => {
        expect(isSkipBusyColdCall(ON)).toBe(true);
        expect(isSkipBusyColdCall({ skipBusy: EnumColdCallSkipBusy.N })).toBe(
            false,
        );
        expect(isSkipBusyColdCall({})).toBe(false);
    });
});

describe('findBusyBaseDeals', () => {
    it('флага нет — обхода нет, даже при чужой открытой основной', () => {
        expect(findBusyBaseDeals({}, [deal(700, '448')])).toEqual([]);
        expect(
            findBusyBaseDeals({ skipBusy: EnumColdCallSkipBusy.N }, [
                deal(700, '448'),
            ]),
        ).toEqual([]);
    });

    it('открытых основных нет — обхода нет', () => {
        expect(findBusyBaseDeals(ON, [])).toEqual([]);
    });

    it('чужая открытая основная — клиент занят', () => {
        expect(findBusyBaseDeals(ON, [deal(700, '448')])).toEqual([
            { dealId: 700, responsibleId: 448 },
        ]);
    });

    it('основная без ответственного тоже считается работой', () => {
        expect(findBusyBaseDeals(ON, [deal(700, '0')])).toEqual([
            { dealId: 700, responsibleId: 0 },
        ]);
    });

    it('несколько основных — свежие первыми; закрытая не считается', () => {
        expect(
            findBusyBaseDeals(ON, [
                deal(700, '448'),
                deal(900, '447'),
                deal(800, '449', 'Y'),
            ]),
        ).toEqual([
            { dealId: 900, responsibleId: 447 },
            { dealId: 700, responsibleId: 448 },
        ]);
    });
});

describe('buildColdSkipBusyNote', () => {
    const names = { 448: 'Иван Петров' };

    it('одна сделка: что случилось, чья сделка со ссылкой, что не тронуто', () => {
        const note = buildColdSkipBusyNote({
            domain: 'd.b24.ru',
            deals: [{ dealId: 700, responsibleId: 448 }],
            names,
        });
        expect(note.split('\n')).toEqual([
            '<b>Холодный обзвон не поставлен</b>: клиент уже в работе.',
            'Открытая основная сделка: <a href="https://d.b24.ru/crm/deal/details/700/" target="_blank">#700</a> — Иван Петров.',
            'Сделки и задачи клиента не изменены.',
        ]);
    });

    it('имя не нашлось — честный номер сотрудника; без ответственного — так и пишем', () => {
        const note = buildColdSkipBusyNote({
            domain: 'd.b24.ru',
            deals: [
                { dealId: 900, responsibleId: 450 },
                { dealId: 700, responsibleId: 0 },
            ],
            names,
        });
        expect(note).toContain('Открытые основные сделки: ');
        expect(note).toContain('#900</a> — сотрудник #450; ');
        expect(note).toContain('#700</a> — без ответственного.');
    });

    it('больше пяти сделок — остальные числом', () => {
        const deals = [7, 6, 5, 4, 3, 2, 1].map(n => ({
            dealId: n * 100,
            responsibleId: 448,
        }));
        const note = buildColdSkipBusyNote({
            domain: 'd.b24.ru',
            deals,
            names,
        });
        expect(note).toContain('#300</a> — Иван Петров и ещё 2.');
        expect(note).not.toContain('#200');
    });
});
