import {
    methodologyHasLayout,
    withMethodologyLayout,
} from '../methodology-layout';
import type { Methodology } from '../methodology.types';
import { POLYANSKY_METHODOLOGY } from '../polyansky.methodology';
import {
    LAYOUT_KEYS,
    PLAIN,
    outcomeOf,
    point,
    raw,
} from './methodology-layout.fixture';

/**
 * Методики без goals и groupTitles — встроенный «Полянский», с group для
 * раздельных запросов и badge для фильтров — получают итог прежним до ключа.
 */
describe('итог методики без раскладки «от цели»: без новых ключей', () => {
    it('group и badge у пунктов без goals и groupTitles (раздельные запросы, фильтры) — итог тот же объект', () => {
        const groupsOnly: Methodology = {
            ...PLAIN,
            passMode: 'groups',
            checkpoints: [
                point('pres.needs', { badge: 'Потребности', group: 'needs' }),
                point('pres.demo_agreed', { badge: 'Демо', group: 'demo' }),
            ],
        };
        expect(methodologyHasLayout(groupsOnly)).toBe(false);
        const outcome = outcomeOf(groupsOnly);
        expect(
            withMethodologyLayout(groupsOnly, 'presentation', outcome),
        ).toBe(outcome);
        expect(Object.keys(outcome)).toEqual(
            expect.not.arrayContaining(LAYOUT_KEYS),
        );
        for (const item of outcome.checkpoints) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['group', 'badge']),
            );
        }
    });

    it('методика без новых полей и без групп — итог без новых ключей, хотя бейджи в конфиге есть', () => {
        const outcome = outcomeOf(PLAIN);
        expect(Object.keys(outcome)).toEqual(
            expect.not.arrayContaining(LAYOUT_KEYS),
        );
        for (const item of outcome.checkpoints) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['group', 'badge']),
            );
        }
        expect(methodologyHasLayout(PLAIN)).toBe(false);
    });

    it('встроенный «Полянский» — без изменений: раскладки нет, итог тот же объект', () => {
        expect(methodologyHasLayout(POLYANSKY_METHODOLOGY)).toBe(false);
        const outcome = outcomeOf(POLYANSKY_METHODOLOGY, 'presentation', {
            checkpoints: POLYANSKY_METHODOLOGY.checkpoints
                .filter(item => item.rule === undefined)
                .map(item => raw(item.code, 'done')),
            spirals: null,
        });
        expect(
            withMethodologyLayout(
                POLYANSKY_METHODOLOGY,
                'presentation',
                outcome,
            ),
        ).toBe(outcome);
        expect(Object.keys(outcome)).toEqual(
            expect.not.arrayContaining(LAYOUT_KEYS),
        );
        for (const item of outcome.checkpoints) {
            expect(Object.keys(item)).toEqual(
                expect.not.arrayContaining(['group', 'badge']),
            );
        }
    });
});
