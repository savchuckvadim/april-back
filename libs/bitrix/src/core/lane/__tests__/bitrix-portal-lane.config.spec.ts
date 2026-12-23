import {
    bitrixLaneKeys,
    isHeavyBitrixMethod,
    usesBitrixPortalLane,
} from '../bitrix-portal-lane.config';

/** Какие вызовы идут через место фона портала. */
describe('место фона портала: какие вызовы', () => {
    it.each([
        'batch',
        'lists.element.get',
        'tasks.task.list',
        'tasks.task.history.list',
        'voximplant.statistic.get',
        'crm.item.list',
        'crm.activity.list',
        'rpa.item.list',
        'task.checklistitem.getlist',
        'disk.storage.getList',
        'imopenlines.v2.Session.list',
    ])('%s — тяжёлый', method => {
        expect(isHeavyBitrixMethod(method)).toBe(true);
    });

    it.each([
        'crm.deal.get',
        'crm.deal.update',
        'crm.item.add',
        'lists.element.update',
        'user.get',
        'crm.timeline.comment.add',
        'tasks.task.get',
    ])('%s — лёгкий, идёт мимо', method => {
        expect(isHeavyBitrixMethod(method)).toBe(false);
    });

    it('без настройки портала или с «нет» — мимо, даже тяжёлый', () => {
        expect(usesBitrixPortalLane('batch', undefined)).toBe(false);
        expect(usesBitrixPortalLane('batch', {})).toBe(false);
        expect(
            usesBitrixPortalLane('batch', { backgroundLaneEnabled: false }),
        ).toBe(false);
    });

    it('включено на портале — только тяжёлые методы', () => {
        const on = { backgroundLaneEnabled: true };

        expect(usesBitrixPortalLane('batch', on)).toBe(true);
        expect(usesBitrixPortalLane('crm.deal.get', on)).toBe(false);
    });

    it('ключи — свои у каждого портала', () => {
        const a = bitrixLaneKeys('a.bitrix24.ru');
        const b = bitrixLaneKeys('b.bitrix24.ru');

        expect(a.slot).toBe('bitrix:lane:a.bitrix24.ru:slot');
        expect(new Set(Object.values(a)).size).toBe(5);
        expect(
            Object.values(a).some(key => Object.values(b).includes(key)),
        ).toBe(false);
    });
});
