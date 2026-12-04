import { Logger } from '@nestjs/common';
import { buildCallReportSmartFields } from '@lib/call-lib/call-report/services/call-report-smart-fields.builder';
import type { CallReportSmartWriteMode } from '@lib/call-lib/call-report/services/call-report-smart-writer.types';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { buildAgentSmartItemInput } from '../services/agent-analysis-smart-input.mapper';

/**
 * Общая фикстура спеков правил показа разбора: журнал-шпион, разбор с
 * заполненными чек-листами и поля карточки по разбору — та же раскладка,
 * что у приёма (маппер + сборка полей).
 */

export const log = jest.fn<void, [string]>();
export const warn = jest.fn<void, [string]>();
export const logger = { log, warn } as unknown as Logger;

export const dtoOf = (
    overrides: Partial<AgentCallAnalysisDto> = {},
): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        summary: 'Итог разговора',
        ...overrides,
    }) as AgentCallAnalysisDto;

/** Разбор с заполненными чек-листами «Хвост» и 5К. */
export const withChecklists = (callType: string): AgentCallAnalysisDto =>
    dtoOf({
        callType,
        hvostDone: true,
        hvostAnalysis: '1. ЖЕЛАНИЕ РАБОТАТЬ — ✓ клиенту понравилось',
        hvostSteps: {
            desire: true,
            offered: true,
            priceReaction: true,
            decisionProcess: true,
            decisionWay: true,
        },
        fiveKDone: false,
        fiveKAnalysis: 'КЛИЕНТ — юрист\nКОЛЛЕГИ — не выяснено',
        fiveKItems: { client: true, colleagues: false },
    });

export const CHECKLIST_NULLS = {
    hvostDone: null,
    hvostAnalysis: null,
    hvostSteps: null,
    fiveKDone: null,
    fiveKAnalysis: null,
    fiveKItems: null,
};

/**
 * Поля карточки по разбору — та же раскладка, что у приёма; режим —
 * новая карточка или обновление существующей (переразбор, перезапись).
 */
export const smartFieldsOf = (
    dto: AgentCallAnalysisDto,
    mode: CallReportSmartWriteMode,
): Record<string, unknown> =>
    buildCallReportSmartFields(
        buildAgentSmartItemInput({
            row: { id: '42', activityId: '101', text: 'расшифровка' } as never,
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
            ufKeyByCode: {},
            enumItems: { CALL_TYPE: { presentation: 51, decision: 52 } },
        },
        logger,
        mode,
    ) as Record<string, unknown>;

/** Поля чек-листов «Хвост» и 5К в запросе: ключ → значение. */
export const checklistFieldsOf = (
    fields: Record<string, unknown>,
): Record<string, unknown> =>
    Object.fromEntries(
        Object.entries(fields).filter(([key]) =>
            /^ufCrm128(Hvost|FiveK)/.test(key),
        ),
    );
