import type {
    AgentAnalysisVersionsDto,
    AgentCallAnalysisDto,
} from '../dto/agent-analysis-request.dto';
import {
    analysisRulesTagOfDto,
    applyAnalysisRules,
} from '../services/agent-analysis-rules.util';

/**
 * Страховки правил разбора портала после модели (02.12.2026): флаг правила
 * — из метки правил самого разбора (`versions.rules`, до версий — служебная
 * `rulesTag`), не из настроек портала. Разбор без метки не меняется.
 */

const VERSIONS: AgentAnalysisVersionsDto = {
    prompt: 'focus-v3.5-2026-11-26',
    rubric: 'sections-7-v2',
    registry: 'abc',
    attribution: '2026-08-24',
    classifier: '2026-10-21',
};

const dto = (patch: Partial<AgentCallAnalysisDto>): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        sections: [{ section: 'NEEDS', relevance: 70, score: 4 }],
        ...patch,
    }) as AgentCallAnalysisDto;

const logger = { log: jest.fn() };

describe('agent-analysis-rules.util', () => {
    it('метка правил: из версий; до версий — служебная метка; нет — null', () => {
        expect(
            analysisRulesTagOfDto({
                versions: { ...VERSIONS, rules: 'cold-demo@1' },
            }),
        ).toBe('cold-demo@1');
        expect(analysisRulesTagOfDto({ rulesTag: 'cold-demo@1' })).toBe(
            'cold-demo@1',
        );
        expect(
            analysisRulesTagOfDto({
                versions: { ...VERSIONS, rules: '' },
                rulesTag: 'cold-demo@1',
            }),
        ).toBe('cold-demo@1');
        expect(analysisRulesTagOfDto({ versions: VERSIONS })).toBeNull();
        expect(analysisRulesTagOfDto({})).toBeNull();
    });

    it('старый разбор и разбор портала без правил — тот же объект, без журнала', () => {
        const old = dto({ versions: VERSIONS });
        const fresh = dto({});

        expect(applyAnalysisRules('transcription 5', old, logger)).toBe(old);
        expect(applyAnalysisRules('transcription 5', fresh, logger)).toBe(
            fresh,
        );
        expect(logger.log).not.toHaveBeenCalled();
    });

    it('метка правил есть, но тип звонка вне правил — разбор как прислала модель', () => {
        const ruled = dto({ versions: { ...VERSIONS, rules: 'cold-demo@1' } });

        expect(applyAnalysisRules('transcription 5', ruled, logger)).toEqual(
            ruled,
        );
    });
});
