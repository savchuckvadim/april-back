import { CALL_REPORT_OUTCOME_CODES } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { AgentNextStepDto } from '../dto/agent-analysis-request.dto';
import { reconcileAgreedStepOutcome } from '../services/agent-analysis-agreed-step.util';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';
import {
    agreedStepDto as dto,
    makeLogger,
} from './agent-analysis-agreed-step.fixture';

/**
 * Правило портала agreed_step после модели: назначен созвон, а исход —
 * «продвинут». Созвон сделку не двигает (живой показ 08.12.2026: «позвоню
 * в четверг, спрошу, как вам система» после «очень дорого» — на странице
 * стояло «Продвинут: показ, доступ, КП или счёт»).
 */
const FEEDBACK_CALL: AgentNextStepDto = {
    set: true,
    kind: 'callback',
    description: 'Созвон в четверг для получения обратной связи',
    date: '2026-12-10',
};

describe('правило agreed_step: назначен созвон, исход «продвинут»', () => {
    it('созвон с датой: «перезвон с датой», шаг прежний, строка журнала с номером расшифровки', () => {
        const { logger, log } = makeLogger();
        const source = dto('advanced', FEEDBACK_CALL);
        const result = reconcileAgreedStepOutcome('5977', source, logger);
        expect(result.outcome).toBe('callback_dated');
        expect(result.nextStep).toBe(FEEDBACK_CALL);
        expect(source.outcome).toBe('advanced');
        expect(log).toHaveBeenCalledTimes(1);
        const line = log.mock.calls[0][0];
        expect(line).toContain('5977');
        expect(line).toContain('advanced → callback_dated');
    });

    it('созвон со временем без даты — тоже «перезвон с датой»', () => {
        const { logger } = makeLogger();
        const step: AgentNextStepDto = {
            set: true,
            kind: 'callback',
            time: 'в четверг',
        };
        expect(
            reconcileAgreedStepOutcome('1', dto('advanced', step), logger)
                .outcome,
        ).toBe('callback_dated');
    });

    it('созвон без даты и времени — «отложено без даты»', () => {
        const { logger, log } = makeLogger();
        const step: AgentNextStepDto = { set: true, kind: 'callback' };
        expect(
            reconcileAgreedStepOutcome('1', dto('advanced', step), logger)
                .outcome,
        ).toBe('postponed');
        expect(log.mock.calls[0][0]).toContain('advanced → postponed');
    });

    it.each(
        CALL_REPORT_OUTCOME_CODES.filter(code => code !== 'advanced').map(
            code => [code],
        ),
    )('созвон с исходом %s — правило не трогает', outcome => {
        const { logger, log } = makeLogger();
        const source = dto(outcome, FEEDBACK_CALL);
        expect(reconcileAgreedStepOutcome('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it('без правила — без изменений (прочие порталы), в том числе через normalizeAgentAnalysis', () => {
        const { logger, log } = makeLogger();
        const source = dto('advanced', FEEDBACK_CALL, null);
        expect(reconcileAgreedStepOutcome('5977', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
        expect(
            normalizeAgentAnalysis('5977', 'agent', source, logger).outcome,
        ).toBe('advanced');
    });

    it('с правилом через normalizeAgentAnalysis: показ прошёл, назначен созвон — «перезвон с датой», повтор ничего не меняет', () => {
        const { logger } = makeLogger();
        const once = normalizeAgentAnalysis(
            '5977',
            'agent',
            dto('advanced', FEEDBACK_CALL),
            logger,
        );
        expect(once.outcome).toBe('callback_dated');
        expect(
            normalizeAgentAnalysis('5977', 'agent', once, logger).outcome,
        ).toBe('callback_dated');
    });
});
