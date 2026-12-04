import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { renderMethodologyCheckpointsComment } from '../services/agent-analysis-methodology-render.util';

const point = (
    code: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title: `Пункт ${code}`,
    status: 'done',
    mandatory: true,
    source: 'model',
    quote: `цитата ${code}`,
    startSec: 61,
    endSec: 64,
    ...over,
});

const commentOf = (checkpoints: Record<string, unknown>[]) =>
    renderMethodologyCheckpointsComment({
        callType: 'presentation',
        methodology: {
            code: 'votes',
            version: '1.0.0',
            title: 'Голосование',
            checkpointsDone: 1,
            checkpointsTotal: 2,
            checkpointsUnstable: 1,
            spirals: null,
            spiralsFull: null,
            spiralsMinFull: null,
            checkpoints,
        },
    } as unknown as AgentCallAnalysisDto);

/**
 * Неустойчивый пункт в ленте сделки (04.12.2026): ответы модели разошлись —
 * ни ✓, ни ✗ и без цитаты одной из попыток; исключённый ошибкой пункт —
 * обычное «пропущено».
 */
describe('agent-analysis-methodology-render.util: устойчивость выводов', () => {
    it('неустойчивый пункт — «не определить: ответы разошлись» без отметки и цитаты', () => {
        const comment = commentOf([
            point('needs'),
            point('system', {
                unstable: true,
                votes: { done: 1, missed: 1, not_applicable: 1 },
            }),
        ]);
        expect(comment).toContain(
            'не определить: ответы разошлись — Пункт system',
        );
        expect(comment).not.toContain('✓ Пункт system');
        expect(comment).not.toContain('цитата system');
        expect(comment).toContain('✓ Пункт needs — «цитата needs» (01:01)');
    });

    it('исключённый пункт — «✗ … — пропущено»', () => {
        const comment = commentOf([
            point('decision', {
                status: 'missed',
                quote: null,
                startSec: null,
                endSec: null,
                excludedBy: 'feedback',
            }),
        ]);
        expect(comment).toContain('✗ Пункт decision — пропущено');
    });
});
