import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { normalizeEndedBy } from '../services/agent-analysis-ended-by.util';

/**
 * Признак «кто закончил разговор» (endedBy, focus-v3.9) при приёме: код
 * справочника и null — как есть, нет поля — старый разбор, чужое значение —
 * null со строкой в журнале. Исходный dto не мутируется.
 */
const dto = (patch: Partial<AgentCallAnalysisDto>): AgentCallAnalysisDto =>
    ({ callType: 'presentation', summary: 'итог', ...patch }) as never;

const makeLogger = () => {
    const log = jest.fn<void, [string]>();
    return { logger: { log }, log };
};

describe('normalizeEndedBy', () => {
    it('client и null — тот же объект, журнал пуст', () => {
        const { logger, log } = makeLogger();
        for (const endedBy of ['client', null] as const) {
            const source = dto({ endedBy });
            expect(normalizeEndedBy('t', source, logger)).toBe(source);
        }
        expect(log).not.toHaveBeenCalled();
    });

    it('поля нет (старый разбор) — тот же объект, поле не появляется', () => {
        const { logger } = makeLogger();
        const source = dto({});
        const result = normalizeEndedBy('t', source, logger);
        expect(result).toBe(source);
        expect(result).not.toHaveProperty('endedBy');
    });

    it('чужое значение (строка, пустая строка, число) — null, строка в журнал, исходный dto не тронут', () => {
        const { logger, log } = makeLogger();
        for (const value of ['manager', '', 7]) {
            const source = dto({ endedBy: value as never });
            const result = normalizeEndedBy('transcription 11', source, logger);
            expect(result.endedBy).toBeNull();
            expect(result).not.toBe(source);
            expect(source.endedBy).toBe(value);
        }
        expect(log).toHaveBeenCalledTimes(3);
        expect(log.mock.calls[0][0]).toContain('manager');
        expect(log.mock.calls[0][0]).toContain('transcription 11');
    });

    it('идемпотентна: после приведения повторный вызов возвращает тот же объект', () => {
        const { logger, log } = makeLogger();
        const once = normalizeEndedBy(
            't',
            dto({ endedBy: 'x' as never }),
            logger,
        );
        log.mockClear();
        expect(normalizeEndedBy('t', once, logger)).toBe(once);
        expect(log).not.toHaveBeenCalled();
    });
});
