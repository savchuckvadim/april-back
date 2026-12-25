import { BoundedLabel, LABEL_OTHER } from '../labels/bounded-label';
import {
    capPortalCombination,
    normalizePortalLabel,
    PORTAL_LABEL_MAX,
    PORTAL_LABEL_UNKNOWN,
    PortalLabel,
} from '../labels/portal-label';

describe('BoundedLabel: потолок разных значений метки', () => {
    it('первые max значений проходят как есть, остальные — other', () => {
        const label = new BoundedLabel(2);
        expect(label.admit('a')).toBe('a');
        expect(label.admit('b')).toBe('b');
        expect(label.admit('c')).toBe(LABEL_OTHER);
        // Принятое раньше место не теряет.
        expect(label.admit('a')).toBe('a');
    });

    it('peek места не занимает и незнакомое отдаёт как other', () => {
        const label = new BoundedLabel(1);
        expect(label.peek('a')).toBe(LABEL_OTHER);
        expect(label.admit('b')).toBe('b');
        expect(label.peek('b')).toBe('b');
    });
});

describe('PortalLabel: домен портала в метке', () => {
    it.each([
        ['Garant.Bitrix24.RU', 'garant.bitrix24.ru'],
        ['  https://garant.bitrix24.ru/crm/deal/1/ ', 'garant.bitrix24.ru'],
        ['garant.bitrix24.ru:443', 'garant.bitrix24.ru'],
        ['garant.bitrix24.ru?user=5', 'garant.bitrix24.ru'],
        ['crm.my-company.ru', 'crm.my-company.ru'],
    ])('%s -> %s', (raw, expected) => {
        expect(normalizePortalLabel(raw)).toBe(expected);
    });

    it.each([
        [undefined],
        [null],
        [''],
        ['   '],
        ['localhost'],
        ['Иванов Иван'],
        ['a b.ru'],
        ['-bad.ru'],
        [`${'a'.repeat(260)}.ru`],
    ])('не имя хоста (%s) -> unknown', raw => {
        expect(normalizePortalLabel(raw)).toBe(PORTAL_LABEL_UNKNOWN);
    });

    it('по умолчанию 30 порталов, 31-й — other', () => {
        const portals = new PortalLabel();
        for (let i = 0; i < PORTAL_LABEL_MAX; i += 1) {
            expect(portals.admit(`p${i}.bitrix24.ru`)).toBe(
                `p${i}.bitrix24.ru`,
            );
        }
        expect(PORTAL_LABEL_MAX).toBe(30);
        expect(portals.admit('extra.bitrix24.ru')).toBe(LABEL_OTHER);
        expect(portals.admit('P0.bitrix24.ru')).toBe('p0.bitrix24.ru');
    });

    it('unknown места не занимает, разные записи одного домена — одно место', () => {
        const portals = new PortalLabel(1);
        expect(portals.admit('')).toBe(PORTAL_LABEL_UNKNOWN);
        expect(portals.admit('https://One.bitrix24.ru/')).toBe(
            'one.bitrix24.ru',
        );
        expect(portals.admit('one.bitrix24.ru')).toBe('one.bitrix24.ru');
        expect(portals.admit('two.bitrix24.ru')).toBe(LABEL_OTHER);
    });

    it('peek: неподтверждённый домен места не занимает', () => {
        const portals = new PortalLabel(1);
        expect(portals.peek('fake.bitrix24.ru')).toBe(LABEL_OTHER);
        expect(portals.peek(undefined)).toBe(PORTAL_LABEL_UNKNOWN);
        expect(portals.admit('real.bitrix24.ru')).toBe('real.bitrix24.ru');
        expect(portals.peek('real.bitrix24.ru')).toBe('real.bitrix24.ru');
    });
});

describe('capPortalCombination: потолок сочетаний портала с другими метками', () => {
    it('не влезло — портал other, unknown и other места не занимают', () => {
        const combinations = new BoundedLabel(2);
        const cap = (portal: string, page: string) =>
            capPortalCombination(combinations, portal, page);
        expect(cap(PORTAL_LABEL_UNKNOWN, 'all')).toBe(PORTAL_LABEL_UNKNOWN);
        expect(cap(LABEL_OTHER, 'all')).toBe(LABEL_OTHER);
        expect(cap('a.ru', 'all')).toBe('a.ru');
        expect(cap('a.ru', 'digest')).toBe('a.ru');
        expect(cap('b.ru', 'all')).toBe(LABEL_OTHER);
        expect(cap('a.ru', 'all')).toBe('a.ru');
    });
});
