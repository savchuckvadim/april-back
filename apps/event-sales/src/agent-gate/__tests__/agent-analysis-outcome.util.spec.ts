import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_NEXT_STEP_KINDS,
    CALL_REPORT_OUTCOME_CODES,
    type CallReportNextStepKind,
    type CallReportOutcomeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentCallAnalysisDto,
    AgentNextStepDto,
} from '../dto/agent-analysis-request.dto';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';
import { reconcileOutcomeWithNextStep } from '../services/agent-analysis-outcome.util';

/**
 * Прод 07.12.2026, звонок 5741: «Отложено без даты» при шаге «перезвонить
 * 16.12.2026, первая половина дня». Исход правится по виду шага.
 */
function makeLogger() {
    const log = jest.fn<void, [string]>();
    const warn = jest.fn<void, [string]>();
    return { logger: { log, warn } as unknown as Logger, log, warn };
}

const CASE_5741: AgentNextStepDto = {
    set: true,
    kind: 'callback',
    description: 'Перезвонить клиенту в среду первой половине дня',
    date: '2026-12-16',
    time: 'первая половина дня',
};

const dto = (
    outcome: CallReportOutcomeCode | null | undefined,
    nextStep: AgentNextStepDto | undefined,
): AgentCallAnalysisDto =>
    ({
        callType: 'cold',
        presentationDone: false,
        outcome,
        nextStep,
    }) as AgentCallAnalysisDto;

describe('reconcileOutcomeWithNextStep', () => {
    it('случай 5741: созвон с датой и временем — «перезвон с датой», одна строка журнала', () => {
        const { logger, log } = makeLogger();
        const source = dto('postponed', CASE_5741);
        const result = reconcileOutcomeWithNextStep('5741', source, logger);
        expect(result.outcome).toBe('callback_dated');
        expect(source.outcome).toBe('postponed');
        expect(log).toHaveBeenCalledTimes(1);
        const line = log.mock.calls[0][0];
        expect(line).toContain('5741');
        expect(line).toContain('postponed → callback_dated');
        expect(line).toContain('с датой или временем');
    });

    it.each<[CallReportNextStepKind, CallReportOutcomeCode]>([
        ['presentation', 'advanced'],
        ['demo_access', 'advanced'],
        ['offer', 'advanced'],
        ['invoice', 'advanced'],
        ['callback', 'callback_dated'],
        ['other', 'callback_dated'],
    ])('вид шага %s с датой → %s', (kind, expected) => {
        const { logger } = makeLogger();
        const step = { set: true, kind, date: '2026-12-16' };
        expect(
            reconcileOutcomeWithNextStep('1', dto('postponed', step), logger)
                .outcome,
        ).toBe(expected);
    });

    it('все виды шага разобраны: продвигающие — «продвинут», прочие — «перезвон»', () => {
        const { logger } = makeLogger();
        for (const kind of CALL_REPORT_NEXT_STEP_KINDS) {
            const step = { set: true, kind, time: '11:00' };
            const result = reconcileOutcomeWithNextStep(
                '1',
                dto('postponed', step),
                logger,
            ).outcome;
            expect(['advanced', 'callback_dated']).toContain(result);
        }
    });

    it('показ только со временем — «продвинут» (случай 5813)', () => {
        const { logger } = makeLogger();
        const step = {
            set: true,
            kind: 'presentation' as const,
            time: 'с часу до двух',
        };
        expect(
            reconcileOutcomeWithNextStep('5813', dto('postponed', step), logger)
                .outcome,
        ).toBe('advanced');
    });

    it('вид шага не задан — «перезвон с датой»', () => {
        const { logger } = makeLogger();
        const step = { set: true, kind: null, date: '2026-12-16' };
        expect(
            reconcileOutcomeWithNextStep('1', dto('postponed', step), logger)
                .outcome,
        ).toBe('callback_dated');
    });

    it.each<CallReportNextStepKind>([
        'presentation',
        'demo_access',
        'offer',
        'invoice',
    ])('продвигающий шаг %s без даты и времени — «продвинут»', kind => {
        const { logger, log } = makeLogger();
        const step = {
            set: true,
            kind,
            description: 'Менеджер направляет КП на почту',
        };
        expect(
            reconcileOutcomeWithNextStep('1', dto('postponed', step), logger)
                .outcome,
        ).toBe('advanced');
        expect(log.mock.calls[0][0]).toContain('без даты и времени');
    });

    it.each<[string, AgentNextStepDto | undefined]>([
        [
            'созвон без даты и времени',
            { set: true, kind: 'callback', date: '', time: null },
        ],
        ['«другое» без даты и времени', { set: true, kind: 'other' }],
        ['вид не задан, без даты и времени', { set: true, kind: null }],
        ['пробелы вместо времени', { set: true, kind: 'callback', time: '  ' }],
        ['шаг не назначен', { ...CASE_5741, set: false }],
        ['шаг-КП не назначен', { set: false, kind: 'offer' }],
        ['шага нет', undefined],
    ])('%s — без изменений и тишина в журнале', (_name, step) => {
        const { logger, log } = makeLogger();
        const source = dto('postponed', step);
        expect(reconcileOutcomeWithNextStep('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it.each(
        [
            ...CALL_REPORT_OUTCOME_CODES.filter(code => code !== 'postponed'),
            null,
            undefined,
        ].map(code => [code]),
    )('исход %s при назначенном шаге — без изменений', outcome => {
        const { logger, log } = makeLogger();
        const source = dto(outcome, CASE_5741);
        expect(reconcileOutcomeWithNextStep('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it('повторный вызов ничего не меняет', () => {
        const { logger } = makeLogger();
        const once = reconcileOutcomeWithNextStep(
            '1',
            dto('postponed', CASE_5741),
            logger,
        );
        expect(reconcileOutcomeWithNextStep('1', once, logger)).toBe(once);
    });
});

describe('normalizeAgentAnalysis: исход против шага', () => {
    it('случай 5741 в нормализованном разборе — «перезвон с датой»', () => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '5741',
            'agent',
            dto('postponed', CASE_5741),
            logger,
        );
        expect(result.outcome).toBe('callback_dated');
    });

    it('дата и описание при set=false: шаг исправлен на назначенный, исход — тоже', () => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '1',
            'agent',
            dto('postponed', { ...CASE_5741, set: false }),
            logger,
        );
        expect(result.nextStep?.set).toBe(true);
        expect(result.outcome).toBe('callback_dated');
    });
});
