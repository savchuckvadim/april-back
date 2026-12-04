import {
    POLYANSKY_METHODOLOGY,
    type Methodology,
    type ResolvedMethodology,
} from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { evaluateMethodologyOfDto } from '../services/call-focus-methodology.util';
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

const withVotes = (
    resolved: ResolvedMethodology,
    passVotes: Methodology['passVotes'],
): ResolvedMethodology => resolvedOf({ ...resolved.methodology, passVotes });

/**
 * Тег сохранённого прохода и голосование (04.12.2026): проход с
 * голосованием и без нельзя подменять друг другом, а тег методик без
 * `passVotes` (и с `passVotes: 1`) не меняется ни на знак — иначе у всех
 * порталов сохранённые проходы станут недействительными.
 */
describe('methodologyPassTagOf: голосование', () => {
    it('тег конфига без поля — прежний, зафиксирован значением', () => {
        expect(methodologyPassTagOf(groupedResolved())).toBe(
            'new-client@1.0.0#cec2e013',
        );
        expect(methodologyPassTagOf(resolvedOf(POLYANSKY_METHODOLOGY))).toBe(
            `${POLYANSKY_METHODOLOGY.code}@${POLYANSKY_METHODOLOGY.version}`,
        );
    });

    it('passVotes: 1 — тег тот же; passVotes: 3 — другой', () => {
        const grouped = groupedResolved();
        expect(methodologyPassTagOf(withVotes(grouped, 1))).toBe(
            'new-client@1.0.0#cec2e013',
        );
        expect(methodologyPassTagOf(withVotes(grouped, 3))).toMatch(
            /^new-client@1\.0\.0#[0-9a-f]{8}$/,
        );
        expect(methodologyPassTagOf(withVotes(grouped, 3))).not.toBe(
            'new-client@1.0.0#cec2e013',
        );
        const polyansky = resolvedOf(POLYANSKY_METHODOLOGY);
        expect(methodologyPassTagOf(withVotes(polyansky, 1))).toBe(
            polyansky.versionTag,
        );
        expect(methodologyPassTagOf(withVotes(polyansky, 3))).not.toBe(
            polyansky.versionTag,
        );
    });

    it('excludedBy и applicable на тег не влияют: они считаются после прохода', () => {
        const grouped = groupedResolved();
        const tweaked = resolvedOf({
            ...grouped.methodology,
            checkpoints: grouped.methodology.checkpoints.map(checkpoint =>
                checkpoint.code === 'pres.needs'
                    ? {
                          ...checkpoint,
                          excludedBy: ['pres.demo_swap'],
                          applicable: { onlyWhenDone: ['pres.client_wants'] },
                      }
                    : checkpoint,
            ),
        });
        expect(methodologyPassTagOf(tweaked)).toBe(
            methodologyPassTagOf(grouped),
        );
    });

    it('сохранённый сведённый ответ берётся по своему тегу и не теряет unstable и голоса', () => {
        const voted = withVotes(groupedResolved(), 3);
        const result = {
            checkpoints: [
                {
                    code: 'pres.needs',
                    status: 'done',
                    quote: 'Итак, вам важны практика и формы.',
                    startSec: null,
                    endSec: null,
                    unstable: true,
                    votes: { done: 1, missed: 1, not_applicable: 1 },
                },
            ],
            spirals: null,
        };
        const stored = methodologyPassToStore(result, voted);
        // Как в хранилище: JSON без классов.
        const kept = JSON.parse(JSON.stringify(stored)) as {
            tag: string;
            result: Record<string, unknown>;
        };
        expect(reusableMethodologyPass(kept, groupedResolved())).toBeNull();
        const reused = reusableMethodologyPass(kept, voted);
        expect(reused).not.toBeNull();

        const checkpoints =
            evaluateMethodologyOfDto(
                {
                    callType: 'presentation',
                    sections: [],
                } as unknown as AgentCallAnalysisDto,
                voted,
                reused,
                null,
            ).methodology?.checkpoints ?? [];
        expect(
            checkpoints.find(item => item.code === 'pres.needs'),
        ).toMatchObject({
            status: 'done',
            unstable: true,
            votes: { done: 1, missed: 1, not_applicable: 1 },
        });
    });
});
