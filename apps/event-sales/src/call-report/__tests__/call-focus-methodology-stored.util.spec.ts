import {
    POLYANSKY_METHODOLOGY,
    type Methodology,
    type ResolvedMethodology,
} from '@lib/call-lib';
import {
    methodologyPassTagOf,
    methodologyPassToStore,
    reusableMethodologyPass,
} from '../services/call-focus-methodology-stored.util';
import { groupedResolved } from './methodology-groups.fixture';

const resolvedOf = (methodology: Methodology): ResolvedMethodology => ({
    methodology,
    scope: 'portal',
    source: 'table',
    versionTag: `${methodology.code}@${methodology.version}`,
});

const FULL = { checkpoints: [], spirals: null };
const PARTIAL = { checkpoints: [], spirals: null, groupsUnchecked: ['demo'] };

/**
 * Сохранённый ответ прохода методики у неполного разбора (правка ревью
 * 02.12.2026): метка с отпечатком пунктов у конфигов с новыми полями,
 * неполный ответ групп не хранится и не берётся.
 */
describe('call-focus-methodology-stored.util', () => {
    it('конфиг без новых полей — метка прежняя: код@версия', () => {
        expect(methodologyPassTagOf(resolvedOf(POLYANSKY_METHODOLOGY))).toBe(
            `${POLYANSKY_METHODOLOGY.code}@${POLYANSKY_METHODOLOGY.version}`,
        );
    });

    it('вид пункта или режим прохода сменились при той же версии — метка другая', () => {
        const grouped = groupedResolved();
        const base = methodologyPassTagOf(grouped);
        expect(base).toMatch(/^new-client@1\.0\.0#[0-9a-f]{8}$/);

        const flipped = resolvedOf({
            ...grouped.methodology,
            checkpoints: grouped.methodology.checkpoints.map(checkpoint =>
                checkpoint.code === 'pres.step'
                    ? { ...checkpoint, kind: 'error' as const }
                    : checkpoint,
            ),
        });
        expect(methodologyPassTagOf(flipped)).not.toBe(base);

        const single = resolvedOf({
            ...grouped.methodology,
            passMode: 'single',
        });
        expect(methodologyPassTagOf(single)).not.toBe(base);
        // Метка стабильна: тот же конфиг — та же метка.
        expect(methodologyPassTagOf(groupedResolved())).toBe(base);
    });

    it('у правки только в правиле кода метка не меняется: модель его не спрашивает', () => {
        const grouped = groupedResolved();
        const ruleTweaked = resolvedOf({
            ...grouped.methodology,
            checkpoints: grouped.methodology.checkpoints.map(checkpoint =>
                checkpoint.rule !== undefined
                    ? { ...checkpoint, kind: 'error' as const }
                    : checkpoint,
            ),
        });
        expect(methodologyPassTagOf(ruleTweaked)).toBe(
            methodologyPassTagOf(grouped),
        );
    });

    it('сохранённый ответ берётся только полный и с той же меткой', () => {
        const grouped = groupedResolved();
        const tag = methodologyPassTagOf(grouped);

        expect(reusableMethodologyPass({ tag, result: FULL }, grouped)).toBe(
            FULL,
        );
        expect(
            reusableMethodologyPass({ tag, result: PARTIAL }, grouped),
        ).toBeNull();
        expect(
            reusableMethodologyPass(
                { tag: grouped.versionTag, result: FULL },
                grouped,
            ),
        ).toBeNull();
        expect(reusableMethodologyPass(undefined, grouped)).toBeNull();
        expect(reusableMethodologyPass({ tag, result: FULL }, null)).toBeNull();
    });

    it('сохраняется только полный ответ — с меткой; неполный и пустой — нет', () => {
        const grouped = groupedResolved();

        expect(methodologyPassToStore(FULL, grouped)).toEqual({
            tag: methodologyPassTagOf(grouped),
            result: FULL,
        });
        expect(methodologyPassToStore(PARTIAL, grouped)).toBeNull();
        expect(methodologyPassToStore(null, grouped)).toBeNull();
        expect(methodologyPassToStore(FULL, null)).toBeNull();
    });
});
