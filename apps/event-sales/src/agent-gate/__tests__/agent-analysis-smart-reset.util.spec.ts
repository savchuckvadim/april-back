import { CALL_REPORT_OUTCOME_CONNECTION_LOST } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentCallAnalysisDto,
    AgentSectionAnalysisDto,
} from '../dto/agent-analysis-request.dto';
import { applyConnectionLostRules } from '../services/agent-analysis-connection-lost.util';
import { buildAgentSmartItemInput } from '../services/agent-analysis-smart-input.mapper';
import {
    smartNeedsFoundOf,
    smartSectionsOf,
} from '../services/agent-analysis-smart-reset.util';

/**
 * Показатели «не оценено» во вход писателя карточки — null («снять»), а не
 * отсутствие поля: иначе переразбор в существующую карточку оставлял
 * значения прошлого разбора (03.12.2026).
 */

const inputOf = (dto: AgentCallAnalysisDto) =>
    buildAgentSmartItemInput({
        row: { id: '42', activityId: '101', text: 'текст' } as never,
        rowLeadId: undefined,
        family: {} as never,
        dealContext: {},
        callDirection: undefined,
        gigachat: {},
        agentName: 'call-report-analyzer',
        dto,
    });

describe('smartNeedsFoundOf: признак потребностей для карточки', () => {
    it('«не оценивалось» по правилу холодного звонка — null', () => {
        expect(smartNeedsFoundOf({ needsNotAssessed: true })).toBeNull();
    });

    it('без метки правила — как в разборе, включая отсутствие', () => {
        expect(smartNeedsFoundOf({ needsFound: true })).toBe(true);
        expect(smartNeedsFoundOf({ needsFound: false })).toBe(false);
        expect(smartNeedsFoundOf({})).toBeUndefined();
    });
});

describe('smartSectionsOf: разделы для карточки', () => {
    it('неактуальный раздел: оценки, разбора и советов нет — null', () => {
        expect(smartSectionsOf([{ section: 'NEEDS', relevance: 0 }])).toEqual([
            {
                section: 'NEEDS',
                relevance: 0,
                score: null,
                analysis: null,
                advice: null,
            },
        ]);
    });

    it('неактуальный раздел с тем, что модель всё же прислала, — присланное остаётся', () => {
        const [section] =
            smartSectionsOf([
                {
                    section: 'PRICE',
                    relevance: 0,
                    analysis: 'до цены не дошли',
                },
            ]) ?? [];
        expect(section).toEqual({
            section: 'PRICE',
            relevance: 0,
            score: null,
            analysis: 'до цены не дошли',
            advice: null,
        });
    });

    it('актуальный раздел: пропуск — «не трогать», лишние поля разбора не передаются', () => {
        const source = {
            section: 'GREETING',
            relevance: 100,
            score: 8,
            quote: 'Добрый день',
        } as AgentSectionAnalysisDto;
        expect(smartSectionsOf([source])).toEqual([
            {
                section: 'GREETING',
                relevance: 100,
                score: 8,
                analysis: undefined,
                advice: undefined,
            },
        ]);
    });

    it('разделов в разборе нет — undefined', () => {
        expect(smartSectionsOf(undefined)).toBeUndefined();
    });

    it('актуальность null из сохранённой записи — раздел не трогается', () => {
        const stored = JSON.parse(
            '[{"section":"NEEDS","relevance":null}]',
        ) as AgentSectionAnalysisDto[];
        expect(smartSectionsOf(stored)).toEqual([
            {
                section: 'NEEDS',
                relevance: null,
                score: undefined,
                analysis: undefined,
                advice: undefined,
            },
        ]);
    });

    it('обрыв связи: недошедшие закрытие и отказ снимаются в карточке', () => {
        const dto = applyConnectionLostRules(
            't',
            {
                callType: 'cold',
                outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
                sections: [
                    { section: 'GREETING', relevance: 100, score: 7 },
                    {
                        section: 'CLOSING',
                        relevance: 80,
                        score: 3,
                        advice: 'Назначить шаг',
                    },
                ],
            } as AgentCallAnalysisDto,
            { log: () => undefined },
        );
        expect(smartSectionsOf(dto.sections)).toEqual([
            expect.objectContaining({ section: 'GREETING', score: 7 }),
            {
                section: 'CLOSING',
                relevance: 0,
                score: null,
                analysis: null,
                advice: null,
            },
        ]);
    });
});

describe('buildAgentSmartItemInput: «не оценено» и «нет поля»', () => {
    it('null чек-листов уходит писателю как null; процент скрипта null — не передаётся (решение 18.11)', () => {
        const input = inputOf({
            callType: 'cold',
            summary: 'x',
            hvostDone: null,
            hvostAnalysis: null,
            hvostSteps: null,
            fiveKDone: null,
            fiveKAnalysis: null,
            fiveKItems: null,
            scriptCompliance: null,
            needsNotAssessed: true,
        } as AgentCallAnalysisDto);
        expect(input).toMatchObject({
            hvostDone: null,
            hvostAnalysis: null,
            hvostSteps: null,
            fiveKDone: null,
            fiveKAnalysis: null,
            fiveKItems: null,
            needsFound: null,
        });
        expect(input.scriptCompliance).toBeUndefined();
    });

    it('полей нет в разборе — во входе писателя их тоже нет (undefined)', () => {
        const input = inputOf({
            callType: 'presentation',
            summary: 'x',
        } as AgentCallAnalysisDto);
        for (const key of [
            'hvostDone',
            'hvostAnalysis',
            'hvostSteps',
            'fiveKDone',
            'fiveKAnalysis',
            'fiveKItems',
            'scriptCompliance',
            'needsFound',
            'sections',
        ] as const) {
            expect(input[key]).toBeUndefined();
        }
    });
});
