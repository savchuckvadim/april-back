import { Logger } from '@nestjs/common';
import { prepareAgentAnalysis } from '../../agent-gate/services/agent-analysis-prepare.util';
import {
    analysisRulesTagFor,
    renderAnalysisRulesBlock,
    renderAnalysisRulesClassifyBlock,
} from '../analysis-rules/analysis-rules.util';
import {
    CALL_COLD_DEMO_BLOCK,
    CALL_COLD_DEMO_RULE_VERSION,
} from '../contracts/call-cold-demo.contract';
import { buildAnalysisVersions } from '../contracts/call-report-versions.const';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { buildReanalysisRecord } from '../use-cases/call-report-reanalyze.record';
import {
    makeFocusService,
    persisted,
    POLYANSKY_RESOLVED,
    RULES_DOMAIN,
} from './analysis-rules.fixture';

/**
 * Правило холодного звонка (cold_demo) на путях повторного разбора:
 * переразбор истории, догон, предпросмотр и test-retest идут через общий
 * повторный прогон (CallAnalysisRerunService → фокус-разбор) и приём
 * (prepareAgentAnalysis) — блок правила доходит до задания, метка — до
 * версий записи, страховка снимает раздел потребностей. Без правила всё как
 * раньше.
 */

const TAG = `cold-demo@${CALL_COLD_DEMO_RULE_VERSION}`;
const ROW = {
    id: '5363',
    domain: RULES_DOMAIN,
    activityId: 'a-1',
    durationSec: '300',
    text: 'Здравствуйте!',
    segments: null,
};

/** Повторный прогон звонка с прошлым разбором типа `callType`. */
async function rerunOf(callType: string, settings: Record<string, unknown>) {
    const focus = makeFocusService(settings, {
        methodology: POLYANSKY_RESOLVED,
    });
    const rerun = new CallAnalysisRerunService(
        { findPipelineById: jest.fn().mockResolvedValue(ROW) } as never,
        focus.service,
        {
            build: jest.fn().mockResolvedValue({ history: [] }),
            renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
        } as never,
        { resolvePricing: jest.fn().mockResolvedValue(0) } as never,
    );
    const outcome = await rerun.rerun({
        transcriptionId: ROW.id,
        source: { classifierCallType: callType, callType },
        model: null,
    });
    if (outcome === null) throw new Error('повторный прогон не собрался');
    return { outcome, calls: focus.calls };
}

const quiet = (): Logger => {
    const logger = new Logger('test');
    jest.spyOn(logger, 'log').mockImplementation();
    jest.spyOn(logger, 'warn').mockImplementation();
    return logger;
};

const needsOf = (sections: { section: string }[] | undefined) =>
    sections?.find(item => item.section === 'NEEDS');

describe('правило холодного звонка: блок задания и метка', () => {
    it('метка версии — «cold-demo@1», без даты', () => {
        expect(CALL_COLD_DEMO_RULE_VERSION).toBe(1);
        expect(analysisRulesTagFor(['cold_demo'])).toBe('cold-demo@1');
        expect(TAG).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    });

    it('блок — у холодного и звонка под презентацию; у остальных типов и у классификатора — ничего', () => {
        expect(renderAnalysisRulesBlock(['cold_demo'], 'cold')).toBe(
            CALL_COLD_DEMO_BLOCK,
        );
        expect(renderAnalysisRulesBlock(['cold_demo'], 'call')).toBe(
            CALL_COLD_DEMO_BLOCK,
        );
        for (const callType of [
            'site_lead',
            'presentation',
            'refine',
            'decision',
            'payment',
            'event_invite',
            'other',
        ]) {
            expect(renderAnalysisRulesBlock(['cold_demo'], callType)).toBe('');
        }
        // Определение типа звонка правило не трогает: инструкция
        // классификатора прежняя (тип — ветка E плана).
        expect(renderAnalysisRulesClassifyBlock(['cold_demo'])).toBe('');
    });

    it('смысл блока: цель — согласие посмотреть систему, потребности неактуальны, вопросы нейтральны, диагностика — только совет', () => {
        for (const phrase of [
            'согласие клиента посмотреть систему',
            'демонстрация или вход по доступу',
            'relevance 0',
            'нейтральны',
            'короткая первичная диагностика',
            'только совет',
        ]) {
            expect(CALL_COLD_DEMO_BLOCK.replace(/\s+/g, ' ')).toContain(phrase);
        }
    });
});

describe('правило холодного звонка на путях повторного разбора', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('холодный: блок в каждом задании прогона, метка и страховка уже в ответе фокус-разбора', async () => {
        const { outcome, calls } = await rerunOf('cold', {
            presentationStrictness: 'strict',
            analysisRules: ['cold_demo'],
        });

        expect(calls.length).toBeGreaterThanOrEqual(6);
        for (const call of calls)
            expect(call.system).toContain(CALL_COLD_DEMO_BLOCK);
        expect(outcome.dto.rulesTag).toBe(TAG);
        expect(needsOf(outcome.dto.sections)).toEqual({
            section: 'NEEDS',
            relevance: 0,
        });
    });

    it('запись переразбора и догона: приём сохраняет страховку, версии несут метку', async () => {
        const { outcome } = await rerunOf('call', {
            presentationStrictness: 'strict',
            analysisRules: ['cold_demo'],
        });
        const dto = prepareAgentAnalysis(
            ROW.id,
            'call-report-reanalyzer',
            outcome.dto,
            300,
            quiet(),
        );
        const record = buildReanalysisRecord({
            row: outcome.row,
            old: { id: '41', user_result: {} },
            dto,
            versions: buildAnalysisVersions('abc'),
            usage: {},
            model: null,
        });
        const saved = record.user_result as {
            versions: Record<string, string>;
            sections: { section: string }[];
        };

        expect(saved.versions.rules).toBe(TAG);
        expect(needsOf(saved.sections)).toEqual({
            section: 'NEEDS',
            relevance: 0,
        });
    });

    it('презентация на портале с правилом: блока нет, раздел потребностей как у модели, метка есть', async () => {
        const { outcome, calls } = await rerunOf('presentation', {
            presentationStrictness: 'strict',
            analysisRules: ['cold_demo'],
        });

        for (const call of calls) {
            expect(call.system).not.toContain(CALL_COLD_DEMO_BLOCK);
        }
        expect(outcome.dto.rulesTag).toBe(TAG);
        expect(needsOf(outcome.dto.sections)).toMatchObject({
            relevance: 60,
            score: 3,
        });
    });

    it('без правила: ни блока, ни метки, раздел потребностей как у модели', async () => {
        const { outcome, calls } = await rerunOf('cold', {
            presentationStrictness: 'strict',
            analysisRules: [],
        });

        for (const call of calls) {
            expect(call.system).not.toContain(CALL_COLD_DEMO_BLOCK);
        }
        expect(persisted(outcome.dto)).not.toHaveProperty('rulesTag');
        expect(needsOf(outcome.dto.sections)).toMatchObject({
            relevance: 60,
            score: 3,
        });
    });
});
