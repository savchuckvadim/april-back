import {
    collapseLaunches,
    isPozvonTarget,
    PozvonLaunch,
    pozvonTargetKey,
} from '../lib/pozvon-targets';

const launch = (id: string, target: PozvonLaunch['target']): PozvonLaunch => ({
    target,
    launchId: id,
    source: 'hook',
    acceptedAt: 0,
});

describe('цели прозвона', () => {
    it('ключ: компания важнее сделки', () => {
        expect(pozvonTargetKey({ companyId: 7 })).toBe('company:7');
        expect(pozvonTargetKey({ dealId: 9 })).toBe('deal:9');
        expect(pozvonTargetKey({ companyId: 7, dealId: 9 })).toBe('company:7');
    });

    it('цель задана, только если есть положительный id', () => {
        expect(isPozvonTarget({})).toBe(false);
        expect(isPozvonTarget({ companyId: 0, dealId: 0 })).toBe(false);
        expect(isPozvonTarget({ dealId: 5 })).toBe(true);
    });

    it('повтор клиента в окне схлопывается, остаётся последний запуск', () => {
        const { unique, collapsed } = collapseLaunches([
            launch('a', { companyId: 1 }),
            launch('b', { companyId: 2 }),
            launch('c', { companyId: 1 }),
        ]);
        expect(unique.map(l => l.launchId)).toEqual(['c', 'b']);
        expect(collapsed.map(l => l.launchId)).toEqual(['a']);
    });
});
