import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_OUTCOME_CODES,
    type CallReportOutcomeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentCallAnalysisDto,
    AgentNextStepDto,
} from '../dto/agent-analysis-request.dto';
import { reconcileAgreedStepOutcome } from '../services/agent-analysis-agreed-step.util';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';
import { reconcileOutcomeWithNextStep } from '../services/agent-analysis-outcome.util';

/**
 * Правило портала agreed_step (07.12.2026) после модели: шаг не назначен —
 * исход «продвинут» / «перезвон с датой» не держится, «отложено без даты».
 * Без метки правила разбор не меняется.
 */
function makeLogger() {
    const log = jest.fn<void, [string]>();
    const warn = jest.fn<void, [string]>();
    return { logger: { log, warn } as unknown as Logger, log, warn };
}

const RULE_TAG = 'agreed-step@1';

/** Обещание менеджера «наберу в понедельник» без договорённости. */
const NOT_SET: AgentNextStepDto = {
    set: false,
    kind: 'callback',
    description: 'Менеджер наберёт в понедельник, уточнит впечатления',
};

const dto = (
    outcome: CallReportOutcomeCode | null | undefined,
    nextStep: AgentNextStepDto | undefined,
    /** Метка правил разбора; null — метки нет. */
    rulesTag: string | null = RULE_TAG,
): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        presentationDone: true,
        outcome,
        nextStep,
        ...(rulesTag === null ? {} : { rulesTag }),
    }) as AgentCallAnalysisDto;

describe('reconcileAgreedStepOutcome', () => {
    it.each<CallReportOutcomeCode>(['advanced', 'callback_dated'])(
        'шаг не назначен, исход %s → postponed, одна строка журнала с номером расшифровки',
        outcome => {
            const { logger, log } = makeLogger();
            const source = dto(outcome, NOT_SET);
            const result = reconcileAgreedStepOutcome('6001', source, logger);
            expect(result.outcome).toBe('postponed');
            expect(source.outcome).toBe(outcome);
            expect(log).toHaveBeenCalledTimes(1);
            const line = log.mock.calls[0][0];
            expect(line).toContain('6001');
            expect(line).toContain(`${outcome} → postponed`);
        },
    );

    it('метка правил в версиях разбора — так же', () => {
        const { logger } = makeLogger();
        const source: AgentCallAnalysisDto = {
            ...dto('advanced', NOT_SET, null),
            versions: {
                prompt: 'focus',
                rubric: 'sections',
                registry: 'r',
                attribution: '2026-08-24',
                classifier: '2026-09-05',
                rules: `cold-demo@1,${RULE_TAG}`,
            },
        };
        expect(reconcileAgreedStepOutcome('1', source, logger).outcome).toBe(
            'postponed',
        );
    });

    it.each(
        [
            ...CALL_REPORT_OUTCOME_CODES.filter(
                code => code !== 'advanced' && code !== 'callback_dated',
            ),
            null,
            undefined,
        ].map(code => [code]),
    )('исход %s при не назначенном шаге — без изменений', outcome => {
        const { logger, log } = makeLogger();
        const source = dto(outcome, NOT_SET);
        expect(reconcileAgreedStepOutcome('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it.each<[string, AgentNextStepDto | undefined]>([
        ['шаг назначен', { set: true, kind: 'presentation', time: '13:00' }],
        ['шага нет', undefined],
    ])('%s — исход «продвинут» без изменений', (_name, step) => {
        const { logger, log } = makeLogger();
        const source = dto('advanced', step);
        expect(reconcileAgreedStepOutcome('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it.each<[string, string | null]>([
        ['метки правил нет', null],
        ['другие правила', 'cold-demo@1,connection-lost@1'],
        ['пустая метка', ''],
    ])('%s — разбор не меняется', (_name, rulesTag) => {
        const { logger, log } = makeLogger();
        const source = dto('advanced', NOT_SET, rulesTag);
        expect(reconcileAgreedStepOutcome('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it('повторный вызов ничего не меняет', () => {
        const { logger } = makeLogger();
        const once = reconcileAgreedStepOutcome(
            '1',
            dto('advanced', NOT_SET),
            logger,
        );
        expect(reconcileAgreedStepOutcome('1', once, logger)).toBe(once);
    });
});

/** Живой звонок 07.12.2026: показ «с 13:00 до 14:00», исход «перезвон с датой». */
const SHOW_STEP: AgentNextStepDto = {
    set: true,
    kind: 'presentation',
    description: 'Наберёт и покажет систему',
    time: 'с 13:00 до 14:00',
};

describe('правило agreed_step: назначен продвигающий шаг, исход «перезвон с датой»', () => {
    it('показ с часу до двух: с правилом — «продвинут», строка журнала с видом шага', () => {
        const { logger, log } = makeLogger();
        const source = dto('callback_dated', SHOW_STEP);
        const result = reconcileAgreedStepOutcome('6002', source, logger);
        expect(result.outcome).toBe('advanced');
        expect(source.outcome).toBe('callback_dated');
        expect(log).toHaveBeenCalledTimes(1);
        const line = log.mock.calls[0][0];
        expect(line).toContain('6002');
        expect(line).toContain('callback_dated → advanced');
        expect(line).toContain('presentation');
    });

    it('показ с часу до двух: без правила — без изменений (прочие порталы)', () => {
        const { logger, log } = makeLogger();
        const source = dto('callback_dated', SHOW_STEP, null);
        expect(reconcileAgreedStepOutcome('6002', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
        expect(
            normalizeAgentAnalysis('6002', 'agent', source, logger).outcome,
        ).toBe('callback_dated');
    });

    it.each(['presentation', 'demo_access', 'offer', 'invoice'] as const)(
        'шаг %s с «перезвоном с датой» — «продвинут»',
        kind => {
            const { logger } = makeLogger();
            const step = { set: true, kind, date: '2026-12-16' };
            expect(
                reconcileAgreedStepOutcome(
                    '1',
                    dto('callback_dated', step),
                    logger,
                ).outcome,
            ).toBe('advanced');
        },
    );

    it.each<[string, AgentNextStepDto]>([
        ['созвон', { set: true, kind: 'callback', date: '2026-12-16' }],
        ['«другое»', { set: true, kind: 'other', date: '2026-12-16' }],
        ['вид не задан', { set: true, kind: null, date: '2026-12-16' }],
    ])('%s с «перезвоном с датой» — без изменений', (_name, step) => {
        const { logger, log } = makeLogger();
        const source = dto('callback_dated', step);
        expect(reconcileAgreedStepOutcome('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });
});

describe('базовое правило и правило agreed_step не пересекаются', () => {
    const steps: readonly (AgentNextStepDto | undefined)[] = [
        SHOW_STEP,
        { set: true, kind: 'presentation', time: 'с часу до двух' },
        { set: true, kind: 'callback', date: '2026-12-16' },
        { set: true, kind: 'offer' },
        { set: true, kind: 'callback' },
        { set: true, kind: 'other', time: '11:00' },
        NOT_SET,
        { set: false, kind: 'presentation', date: '2026-12-16' },
        undefined,
    ];
    const outcomes = [...CALL_REPORT_OUTCOME_CODES, null];

    it('базовое — только «отложено» при назначенном шаге, правило — иные случаи; порядок вызова не важен', () => {
        const { logger } = makeLogger();
        for (const step of steps) {
            for (const outcome of outcomes) {
                const source = dto(outcome, step);
                const base = reconcileOutcomeWithNextStep('1', source, logger);
                const rule = reconcileAgreedStepOutcome('1', source, logger);
                // Оба сразу не срабатывают никогда.
                expect(base !== source && rule !== source).toBe(false);
                if (base !== source) {
                    expect([step?.set, outcome]).toEqual([true, 'postponed']);
                }
                if (rule !== source && step?.set === true) {
                    expect(outcome).toBe('callback_dated');
                }
                // Базовое, потом правило — то же, что в обратном порядке.
                expect(
                    reconcileAgreedStepOutcome('1', base, logger).outcome,
                ).toBe(reconcileOutcomeWithNextStep('1', rule, logger).outcome);
            }
        }
    });

    it('двойной проход normalizeAgentAnalysis ничего не меняет', () => {
        const { logger } = makeLogger();
        for (const step of steps) {
            for (const outcome of outcomes) {
                const once = normalizeAgentAnalysis(
                    '1',
                    'agent',
                    dto(outcome, step),
                    logger,
                );
                const twice = normalizeAgentAnalysis(
                    '1',
                    'agent',
                    once,
                    logger,
                );
                expect([twice.outcome, twice.nextStep?.set]).toEqual([
                    once.outcome,
                    once.nextStep?.set,
                ]);
            }
        }
    });
});

describe('normalizeAgentAnalysis: зеркало agreed_step', () => {
    it('с правилом: «продвинут» без назначенного шага — «отложено»', () => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '6001',
            'agent',
            dto('advanced', NOT_SET),
            logger,
        );
        expect(result.outcome).toBe('postponed');
    });

    it('без правила: «продвинут» без назначенного шага — как прислала модель', () => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '6001',
            'agent',
            dto('advanced', NOT_SET, null),
            logger,
        );
        expect(result.outcome).toBe('advanced');
    });

    it('с правилом: шаг «отложено» назначен — сначала базовое правило, зеркало молчит', () => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '5813',
            'agent',
            dto('postponed', {
                set: true,
                kind: 'presentation',
                time: 'с часу до двух',
            }),
            logger,
        );
        expect(result.outcome).toBe('advanced');
    });

    it('с правилом: дата и описание при set=false — шаг исправлен на назначенный, исход «перезвон» держится', () => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '1',
            'agent',
            dto('callback_dated', {
                set: false,
                kind: 'callback',
                description: 'Клиент просил перезвонить в среду',
                date: '2026-12-16',
            }),
            logger,
        );
        expect(result.nextStep?.set).toBe(true);
        expect(result.outcome).toBe('callback_dated');
    });
});
