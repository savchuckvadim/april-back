import type { ResolvedMethodology } from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    buildMethodologyGroupRequests,
    mergeMethodologyGroupAnswers,
} from '../contracts/methodology-pass-groups.contract';
import { evaluateMethodologyOfDto } from '../services/call-focus-methodology.util';
import { unstableLogNote } from '../services/call-focus-methodology-votes.util';
import { groupAnswer, groupedResolved } from './methodology-groups.fixture';

const DTO = {
    callType: 'presentation',
    sections: [],
} as unknown as AgentCallAnalysisDto;

/** Ответ прохода, где модель сама дописала пункту признаки голосования. */
const RAW = {
    checkpoints: [
        {
            code: 'pres.needs',
            status: 'done',
            quote: 'Итак, вам важны практика и формы.',
            startSec: null,
            endSec: null,
            unstable: true,
            votes: { done: 1, missed: 1 },
        },
    ],
    spirals: null,
};

const voted = (): ResolvedMethodology => {
    const resolved = groupedResolved();
    return {
        ...resolved,
        methodology: { ...resolved.methodology, passVotes: 3 },
    };
};

const needsOf = (resolved: ResolvedMethodology) =>
    evaluateMethodologyOfDto(
        DTO,
        resolved,
        RAW,
        null,
    ).methodology?.checkpoints.find(item => item.code === 'pres.needs');

/**
 * Признаки голосования принимаются только из сведённого ответа (или его
 * сохранённого прохода) у методики с голосованием (правка ревью 04.12.2026):
 * из ответа модели у методики без голосования они отбрасываются.
 */
describe('признаки голосования и ответ модели', () => {
    it('методика без passVotes: unstable и голоса из ответа отброшены, вердикт обычный', () => {
        const needs = needsOf(groupedResolved());
        expect(needs).toMatchObject({ status: 'done' });
        expect(needs).not.toHaveProperty('unstable');
        expect(needs).not.toHaveProperty('votes');
    });

    it('методика с passVotes: 3 — сведённый (сохранённый) ответ несёт признаки', () => {
        expect(needsOf(voted())).toMatchObject({
            status: 'done',
            unstable: true,
            votes: { done: 1, missed: 1 },
        });
    });

    it('склейка ответов групп без голосования признаки из ответа модели не берёт', () => {
        const methodology = groupedResolved().methodology;
        const requests = buildMethodologyGroupRequests(
            methodology,
            'presentation',
        );
        const answers = requests.map(request => {
            const answer = groupAnswer(request.schema) as {
                checkpoints: Record<string, unknown>[];
            };
            return {
                request,
                result: {
                    ...answer,
                    checkpoints: answer.checkpoints.map(item => ({
                        ...item,
                        unstable: true,
                    })),
                },
            };
        });
        const order = requests.flatMap(request => request.codes);
        expect(
            mergeMethodologyGroupAnswers(order, answers).checkpoints.some(
                item => item.unstable === true,
            ),
        ).toBe(false);
        expect(
            mergeMethodologyGroupAnswers(
                order,
                answers,
                true,
            ).checkpoints.every(item => item.unstable === true),
        ).toBe(true);
    });
});

describe('unstableLogNote: журнал итога разбора', () => {
    it('голосование включено — «неустойчивых N» и при нуле; выключено — только при N > 0', () => {
        const methodology = voted().methodology;
        expect(unstableLogNote(methodology, { checkpointsUnstable: 2 })).toBe(
            ', неустойчивых 2',
        );
        expect(unstableLogNote(methodology, {})).toBe(', неустойчивых 0');
        expect(unstableLogNote(groupedResolved().methodology, {})).toBe('');
        expect(
            unstableLogNote(groupedResolved().methodology, {
                checkpointsUnstable: 1,
            }),
        ).toBe(', неустойчивых 1');
        expect(unstableLogNote(null, null)).toBe('');
    });
});
