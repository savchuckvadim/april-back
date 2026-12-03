import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_COLD_DEMO_CALL_TYPES,
    CALL_REPORT_COLD_DEMO_UNREACHED_SECTIONS,
    isColdDemoRuleApplied,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentAnalysisVersionsDto,
    AgentCallAnalysisDto,
    AgentSectionAnalysisDto,
} from '../dto/agent-analysis-request.dto';
import { applyColdDemoRule } from '../services/agent-analysis-cold-demo.util';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';
import { applyAnalysisRules } from '../services/agent-analysis-rules.util';

/**
 * Правило «холодный звонок — цель показ» после модели (cold_demo,
 * 02.12.2026): у разбора с меткой правила и окончательным типом из перечня
 * раздел «Выявление потребностей» — неактуальный этап. Флаг — из метки
 * самого разбора, не из настроек портала: старые разборы без метки не
 * меняются.
 */

const VERSIONS: AgentAnalysisVersionsDto = {
    prompt: 'focus-v3.5-2026-11-26',
    rubric: 'sections-7-v2',
    registry: 'abc',
    attribution: '2026-08-24',
    classifier: '2026-10-21',
};

const section = (
    code: AgentSectionAnalysisDto['section'],
    relevance: number,
    score?: number,
): AgentSectionAnalysisDto => ({
    section: code,
    relevance,
    ...(score === undefined ? {} : { score }),
    analysis: `разбор ${code}`,
    asWas: `как было ${code}`,
    advice: `совет ${code}`,
    alternatives: ['вариант'],
    quote: 'цитата',
});

const SECTIONS = [
    section('GREETING', 100, 8),
    section('NEEDS', 60, 3),
    section('CLOSING', 80, 7),
];

const dto = (patch: Partial<AgentCallAnalysisDto>): AgentCallAnalysisDto =>
    ({
        callType: 'cold',
        sections: SECTIONS,
        needsFound: false,
        ...patch,
    }) as AgentCallAnalysisDto;

const logger = { log: jest.fn() };
const NEEDS_OFF = { section: 'NEEDS', relevance: 0 };

describe('правило холодного звонка: перечни и условие', () => {
    it('типы — холодный и звонок под презентацию; раздел — выявление потребностей', () => {
        expect(CALL_REPORT_COLD_DEMO_CALL_TYPES).toEqual(['cold', 'call']);
        expect(CALL_REPORT_COLD_DEMO_UNREACHED_SECTIONS).toEqual(['NEEDS']);
    });

    it('действует при метке с правилом и типе из перечня', () => {
        expect(isColdDemoRuleApplied('cold-demo@1', 'cold')).toBe(true);
        expect(isColdDemoRuleApplied('x@1,cold-demo@2', 'call')).toBe(true);
        for (const callType of [
            'presentation',
            'site_lead',
            'refine',
            'other',
            null,
        ]) {
            expect(isColdDemoRuleApplied('cold-demo@1', callType)).toBe(false);
        }
        for (const tag of [null, undefined, '', 'pres-visual@1']) {
            expect(isColdDemoRuleApplied(tag, 'cold')).toBe(false);
        }
    });
});

describe('applyColdDemoRule', () => {
    beforeEach(() => logger.log.mockClear());

    it.each(['cold', 'call'])(
        'тип «%s» с меткой: «Выявление потребностей» — актуальность 0 без оценки, текстов и советов; остальные разделы целы',
        callType => {
            const result = applyColdDemoRule(
                'transcription 5',
                dto({ callType }),
                'cold-demo@1',
                logger,
            );

            expect(result.sections).toEqual([
                SECTIONS[0],
                NEEDS_OFF,
                SECTIONS[2],
            ]);
            // Признак потребностей — «не оценивалось», а не «нет».
            expect(result.needsFound).toBeUndefined();
            expect(JSON.parse(JSON.stringify(result))).not.toHaveProperty(
                'needsFound',
            );
            // Явный признак «не оценивалось» — для читателей «нет поля = нет».
            expect(result.needsNotAssessed).toBe(true);
            expect(logger.log).toHaveBeenCalledWith(
                expect.stringContaining('раздел NEEDS (актуальность 60)'),
            );
            expect(logger.log).toHaveBeenCalledWith(
                expect.stringContaining('(нет) → «не оценивалось»'),
            );
        },
    );

    it('раздел уже с актуальностью 0, но с советом — совет снимается', () => {
        const result = applyColdDemoRule(
            'transcription 5',
            dto({ sections: [section('NEEDS', 0)] }),
            'cold-demo@1',
            logger,
        );

        expect(result.sections).toEqual([NEEDS_OFF]);
    });

    it('раздела нет в разборе — добавляется неактуальным', () => {
        const result = applyColdDemoRule(
            'transcription 5',
            dto({ sections: [SECTIONS[0]] }),
            'cold-demo@1',
            logger,
        );

        expect(result.sections).toEqual([SECTIONS[0], NEEDS_OFF]);
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining('раздел NEEDS добавлен неактуальным'),
        );
    });

    it('повторный вызов ничего не меняет — тот же объект, без журнала', () => {
        const once = applyColdDemoRule(
            'transcription 5',
            dto({}),
            'cold-demo@1',
            logger,
        );
        logger.log.mockClear();

        expect(
            applyColdDemoRule('transcription 5', once, 'cold-demo@1', logger),
        ).toBe(once);
        expect(logger.log).not.toHaveBeenCalled();
    });

    it('тип вне перечня или метка без правила — тот же объект: признак и разделы как у модели', () => {
        const presentation = dto({ callType: 'presentation' });
        expect(
            applyColdDemoRule('t', presentation, 'cold-demo@1', logger),
        ).toBe(presentation);
        const other = dto({});
        expect(applyColdDemoRule('t', other, 'pres-visual@1', logger)).toBe(
            other,
        );
        expect(logger.log).not.toHaveBeenCalled();
    });

    it('разбор без разделов: разделы не придумываются, признак потребностей — «не оценивалось»', () => {
        const result = applyColdDemoRule(
            't',
            dto({ sections: undefined, needsFound: true }),
            'cold-demo@1',
            logger,
        );

        expect(result.sections).toBeUndefined();
        expect(result.needsFound).toBeUndefined();
    });
});

describe('applyAnalysisRules и приём разбора', () => {
    beforeEach(() => logger.log.mockClear());

    it('старый разбор без метки правил — тот же объект', () => {
        const old = dto({ versions: VERSIONS });

        expect(applyAnalysisRules('transcription 5', old, logger)).toBe(old);
    });

    it('правило по версиям разбора (приём, переразбор записи) и по служебной метке (фокус-разбор)', () => {
        const byVersions = applyAnalysisRules(
            'transcription 5',
            dto({ versions: { ...VERSIONS, rules: 'cold-demo@1' } }),
            logger,
        );
        const byTag = applyAnalysisRules(
            'Фокус-разбор (gsv)',
            dto({ rulesTag: 'cold-demo@1' }),
            logger,
        );

        expect(byVersions.sections?.[1]).toEqual(NEEDS_OFF);
        expect(byTag.sections?.[1]).toEqual(NEEDS_OFF);
    });

    it('нормализация приёма применяет правило; без метки — раздел как прислала модель', () => {
        const quiet = new Logger('test');
        jest.spyOn(quiet, 'log').mockImplementation();
        jest.spyOn(quiet, 'warn').mockImplementation();

        const ruled = normalizeAgentAnalysis(
            '5',
            'call-report-pipeline',
            dto({ versions: { ...VERSIONS, rules: 'cold-demo@1' } }),
            quiet,
        );
        const old = normalizeAgentAnalysis(
            '5',
            'call-report-pipeline',
            dto({ versions: VERSIONS }),
            quiet,
        );

        expect(ruled.sections?.find(item => item.section === 'NEEDS')).toEqual(
            NEEDS_OFF,
        );
        expect(ruled.needsFound).toBeUndefined();
        expect(ruled.needsNotAssessed).toBe(true);
        expect(old.sections?.find(item => item.section === 'NEEDS')).toEqual(
            SECTIONS[1],
        );
        expect(old.needsFound).toBe(false);
        // Без правила форма записи прежняя: признака в разборе нет.
        expect(JSON.parse(JSON.stringify(old))).not.toHaveProperty(
            'needsNotAssessed',
        );
    });
});
