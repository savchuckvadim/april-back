import { Logger } from '@nestjs/common';
import { buildCallReportSmartFields } from '@lib/call-lib/call-report/services/call-report-smart-fields.builder';
import type { CallReportSmartWriteMode } from '@lib/call-lib/call-report/services/call-report-smart-writer.types';
import {
    CALL_REPORT_ISSUE_CONNECTION_LOST,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentAnalysisVersionsDto,
    AgentCallAnalysisDto,
} from '../dto/agent-analysis-request.dto';
import { applyChecklistLostRule } from '../services/agent-analysis-checklist-lost.util';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';
import { applyAnalysisRules } from '../services/agent-analysis-rules.util';
import { buildAgentSmartItemInput } from '../services/agent-analysis-smart-input.mapper';
import { renderMethodologyComments } from '../services/agent-analysis-text-render.util';

/**
 * Правило портала «чек-листы при обрыве связи» (connection_lost) после
 * модели: при ИСХОДЕ «связь прервалась» — а с версии 2 (09.12.2026) и когда
 * клиент закончил разговор по своим обстоятельствам (endedBy = client) без
 * договорённости и без отказа — пункты «Хвоста» и 5К со значением «нет» —
 * «не оценивалось» (null), итоги — «не оценён» (null), выполненные пункты
 * остаются. Сбой «связь прервалась» в списке сбоев правило не включает.
 * Старый разбор без метки не меняется.
 */

const TAG = 'connection-lost@2';
const VERSIONS: AgentAnalysisVersionsDto = {
    prompt: 'focus-v3.5-2026-11-26',
    rubric: 'sections-7-v2',
    registry: 'abc',
    attribution: '2026-08-24',
    classifier: '2026-10-21',
};

/** Презентация оборвалась на 8-й минуте: модель записала «не выполнено» по недошедшим пунктам. */
const analysis = (
    patch: Partial<AgentCallAnalysisDto> = {},
): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        summary: 'Показ оборвался',
        needsFound: true,
        presentationDone: true,
        outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
        hvostDone: false,
        hvostAnalysis:
            '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — не дошли: связь прервалась.\n' +
            'ИТОГ: не оценён — связь прервалась.',
        hvostSteps: {
            desire: false,
            offered: true,
            priceReaction: false,
            decisionProcess: null,
            decisionWay: false,
        },
        fiveKDone: false,
        fiveKAnalysis:
            'КОЛЛЕГИ — не дошли: связь прервалась.\n' +
            'ИТОГ: не оценён — связь прервалась.',
        fiveKItems: {
            client: true,
            company: true,
            colleagues: false,
            competitor: false,
            criteria: false,
        },
        ...patch,
    }) as AgentCallAnalysisDto;

const logger = { log: jest.fn() };

const quiet = (): Logger => {
    const result = new Logger('test');
    jest.spyOn(result, 'log').mockImplementation();
    jest.spyOn(result, 'warn').mockImplementation();
    return result;
};

describe('applyChecklistLostRule', () => {
    beforeEach(() => logger.log.mockClear());

    it('исход «связь прервалась»: «нет» → «не оценивалось», «да» остаются, итоги — «не оценён»', () => {
        const result = applyChecklistLostRule('t 5', analysis(), TAG, logger);

        expect(result.hvostSteps).toEqual({
            desire: null,
            offered: true,
            priceReaction: null,
            decisionProcess: null,
            decisionWay: null,
        });
        expect(result.fiveKItems).toEqual({
            client: true,
            company: true,
            colleagues: null,
            competitor: null,
            criteria: null,
        });
        expect(result.hvostDone).toBeNull();
        expect(result.fiveKDone).toBeNull();
        // Свободный текст модели код не переписывает.
        expect(result.hvostAnalysis).toBe(analysis().hvostAnalysis);
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining('«Хвост» не оценён'),
        );
    });

    it('итог «да» (всё выполнено до обрыва) остаётся; повтор ничего не меняет', () => {
        const done = analysis({
            hvostDone: true,
            hvostSteps: {
                desire: true,
                offered: true,
                priceReaction: true,
                decisionProcess: true,
                decisionWay: true,
            },
        });
        const once = applyChecklistLostRule('t 5', done, TAG, logger);

        expect(once.hvostDone).toBe(true);
        expect(once.hvostSteps).toEqual(done.hvostSteps);
        logger.log.mockClear();
        expect(applyChecklistLostRule('t 5', once, TAG, logger)).toBe(once);
        expect(logger.log).not.toHaveBeenCalled();
    });

    it('сбой «связь прервалась» при достигнутом итоге, другой тип или метка без правила — тот же объект', () => {
        const issueOnly = analysis({
            outcome: 'advanced',
            issues: [
                { code: CALL_REPORT_ISSUE_CONNECTION_LOST, quote: 'алло?' },
            ],
        } as never);
        expect(applyChecklistLostRule('t', issueOnly, TAG, logger)).toBe(
            issueOnly,
        );
        const decision = analysis({ callType: 'decision' });
        expect(applyChecklistLostRule('t', decision, TAG, logger)).toBe(
            decision,
        );
        const cold = analysis();
        expect(applyChecklistLostRule('t', cold, 'cold-demo@1', logger)).toBe(
            cold,
        );
    });
});

/**
 * Версия 2 правила (09.12.2026): клиент сам закончил разговор по своим
 * обстоятельствам (endedBy = client) при исходе без договорённости и без
 * отказа — чек-листы как при обрыве; успел менеджер договориться — как
 * обычно.
 */
describe('applyChecklistLostRule: клиент закончил разговор по своим обстоятельствам', () => {
    beforeEach(() => logger.log.mockClear());

    it('исход «отложено» и endedBy = client: «нет» → «не оценивалось», итоги — «не оценён», причина в журнале', () => {
        const result = applyChecklistLostRule(
            't 7',
            analysis({ outcome: 'postponed', endedBy: 'client' }),
            TAG,
            logger,
        );

        expect(result.hvostSteps).toEqual({
            desire: null,
            offered: true,
            priceReaction: null,
            decisionProcess: null,
            decisionWay: null,
        });
        expect(result.fiveKDone).toBeNull();
        expect(result.hvostDone).toBeNull();
        expect(result.outcome).toBe('postponed');
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining('клиент закончил разговор'),
        );
    });

    it('успел договориться («перезвон с датой», «продвинут») или клиент отказал — тот же объект', () => {
        for (const outcome of ['callback_dated', 'advanced', 'refused']) {
            const agreed = analysis({
                outcome: outcome as never,
                endedBy: 'client',
            });
            expect(applyChecklistLostRule('t', agreed, TAG, logger)).toBe(
                agreed,
            );
        }
        expect(logger.log).not.toHaveBeenCalled();
    });

    it('признак null — обычное завершение: модельные «нет» остаются', () => {
        const usual = analysis({ outcome: 'postponed', endedBy: null });
        expect(applyChecklistLostRule('t', usual, TAG, logger)).toBe(usual);
    });
});

describe('приём разбора с правилом обрыва связи', () => {
    it('по версиям разбора — применено; старый разбор без метки — как прислала модель', () => {
        const ruled = normalizeAgentAnalysis(
            '5',
            'call-report-pipeline',
            analysis({ versions: { ...VERSIONS, rules: TAG } }),
            quiet(),
        );
        const old = normalizeAgentAnalysis(
            '5',
            'call-report-pipeline',
            analysis({ versions: VERSIONS }),
            quiet(),
        );

        expect(ruled.hvostDone).toBeNull();
        expect(ruled.hvostSteps?.desire).toBeNull();
        expect(ruled.fiveKDone).toBeNull();
        expect(old.hvostDone).toBe(false);
        expect(old.hvostSteps?.desire).toBe(false);
    });

    it('оба правила в метке: на презентации действует только правило обрыва', () => {
        const both = applyAnalysisRules(
            't 5',
            analysis({
                versions: { ...VERSIONS, rules: `cold-demo@1,${TAG}` },
            }),
            logger,
        );

        expect(both.hvostDone).toBeNull();
        expect(both.needsFound).toBe(true);
    });
});

describe('читатели полей чек-листов при обрыве связи', () => {
    const ruled = normalizeAgentAnalysis(
        '5',
        'call-report-pipeline',
        analysis({ versions: { ...VERSIONS, rules: TAG } }),
        quiet(),
    );
    const old = normalizeAgentAnalysis(
        '5',
        'call-report-pipeline',
        analysis({ versions: VERSIONS }),
        quiet(),
    );

    /**
     * Поля карточки по разбору; ключи нужных полей — свои имена. Режим —
     * новая карточка или обновление существующей.
     */
    const fieldsOf = (
        dto: AgentCallAnalysisDto,
        mode: CallReportSmartWriteMode,
    ): Record<string, unknown> =>
        buildCallReportSmartFields(
            buildAgentSmartItemInput({
                row: { id: '42', activityId: '101', text: 'текст' } as never,
                rowLeadId: undefined,
                family: {} as never,
                dealContext: {},
                callDirection: undefined,
                gigachat: {},
                agentName: 'call-report-analyzer',
                dto,
            }),
            {
                entityTypeId: 1056,
                typeId: 128,
                ufKeyByCode: {
                    HVOST_DONE: 'hvostDone',
                    HVOST_DESIRE: 'hvostDesire',
                    HVOST_OFFERED: 'hvostOffered',
                    FIVE_K_DONE: 'fiveKDone',
                    FIVE_K_COLLEAGUES: 'fiveKColleagues',
                },
                enumItems: {},
            },
            quiet(),
            mode,
        ) as Record<string, unknown>;

    it('новая карточка: итоги и недошедшие пункты не пишутся (не «Нет»), выполненные — «Да»', () => {
        const ruledFields = fieldsOf(ruled, 'create');
        expect(ruledFields).not.toHaveProperty('hvostDone');
        expect(ruledFields).not.toHaveProperty('hvostDesire');
        expect(ruledFields).not.toHaveProperty('fiveKDone');
        expect(ruledFields).not.toHaveProperty('fiveKColleagues');
        expect(ruledFields.hvostOffered).toBe(1);

        const oldFields = fieldsOf(old, 'create');
        expect(oldFields.hvostDone).toBe(0);
        expect(oldFields.hvostDesire).toBe(0);
    });

    it('существующая карточка: «не оценено» снимает значения прошлого разбора, «Да» остаётся', () => {
        const ruledFields = fieldsOf(ruled, 'update');
        expect(ruledFields.hvostDone).toBe(0);
        expect(ruledFields.hvostDesire).toBe(0);
        expect(ruledFields.fiveKDone).toBe(0);
        expect(ruledFields.fiveKColleagues).toBe(0);
        expect(ruledFields.hvostOffered).toBe(1);
    });

    it('лента сделки: записи «Хвост НЕ ПРОЙДЕН» и «5К НЕ ЗАКРЫТО» нет', () => {
        const ruledText = renderMethodologyComments(ruled).join('\n');
        expect(ruledText).not.toContain('НЕ ПРОЙДЕН');
        expect(ruledText).not.toContain('НЕ ЗАКРЫТО');
        expect(renderMethodologyComments(old).join('\n')).toContain(
            'НЕ ПРОЙДЕН',
        );
    });
});
