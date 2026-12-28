import {
    IPCallingTasksGroup,
    IPortal,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { fillPortalGapsFromInternal } from '../lib/portal-gap-fill';

const portal = (patch: Partial<IPortal>): IPortal =>
    ({
        domain: 'p.bitrix24.ru',
        key: '',
        deals: [],
        measures: [],
        ...patch,
    }) as IPortal;

describe('fillPortalGapsFromInternal: вебхук (key)', () => {
    it('nestKey-вебхук главнее Laravel-ключа (решение 14.12.2026)', () => {
        const { portal: result, filled } = fillPortalGapsFromInternal(
            portal({ key: 'rest/1/laravel' }),
            portal({ key: 'rest/1/nest' }),
        );
        expect(result.key).toBe('rest/1/nest');
        // замена при заполненном внешнем ключе в лог не пишется
        expect(filled).not.toContain('key');
    });

    it('внешнего ключа нет → берётся nestKey и пишется в лог', () => {
        const { portal: result, filled } = fillPortalGapsFromInternal(
            portal({ key: '' }),
            portal({ key: 'rest/1/nest' }),
        );
        expect(result.key).toBe('rest/1/nest');
        expect(filled).toContain('key');
    });

    it('nestKey не похож на вебхук → остаётся Laravel-ключ', () => {
        const { portal: result } = fillPortalGapsFromInternal(
            portal({ key: 'rest/1/laravel' }),
            portal({ key: 'sk_live_not_a_webhook' }),
        );
        expect(result.key).toBe('rest/1/laravel');
    });

    it('nestKey пуст → Laravel-ключ без изменений', () => {
        const { portal: result } = fillPortalGapsFromInternal(
            portal({ key: 'rest/1/laravel' }),
            portal({ key: '' }),
        );
        expect(result.key).toBe('rest/1/laravel');
    });
});

describe('fillPortalGapsFromInternal: группы задач', () => {
    const group = (bitrixId: number) =>
        ({ group: 'service', bitrixId }) as IPCallingTasksGroup;

    it('локальные свежее слепка — берутся они, в лог не пишутся', () => {
        const { portal: result, filled } = fillPortalGapsFromInternal(
            portal({ callingGroups: [group(41)] }),
            portal({ callingGroups: [group(45)] }),
        );
        expect(result.callingGroups).toEqual([group(45)]);
        expect(filled).toEqual([]);
    });

    it('в локальной сборке групп нет — остаются из слепка', () => {
        const { portal: result } = fillPortalGapsFromInternal(
            portal({ callingGroups: [group(41)] }),
            portal({ callingGroups: [] }),
        );
        expect(result.callingGroups).toEqual([group(41)]);
    });
});
