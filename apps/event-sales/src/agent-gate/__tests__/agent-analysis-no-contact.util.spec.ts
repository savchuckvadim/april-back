import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_OUTCOME_CODES,
    type CallReportOutcomeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentCallAnalysisDto,
    AgentNextStepDto,
} from '../dto/agent-analysis-request.dto';
import {
    isSubstantiveTalk,
    reconcileNoContactOutcome,
} from '../services/agent-analysis-no-contact.util';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';

/**
 * Прод 08.12.2026: показ на 20 минут с названными ценами, собеседник не
 * решает сам — модель поставила исход «Без содержательного контакта».
 */
function makeLogger() {
    const log = jest.fn<void, [string]>();
    const warn = jest.fn<void, [string]>();
    return { logger: { log, warn } as unknown as Logger, log, warn };
}

interface Facts {
    outcome?: CallReportOutcomeCode | null;
    presentationDone?: boolean;
    priceDiscussed?: boolean;
    nextStep?: AgentNextStepDto;
}

const dto = (facts: Facts): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        presentationDone: false,
        outcome: 'no_contact',
        ...facts,
    }) as AgentCallAnalysisDto;

describe('reconcileNoContactOutcome', () => {
    it('показ был, шаг не назначен — «отложено без даты», одна строка журнала', () => {
        const { logger, log } = makeLogger();
        const source = dto({
            presentationDone: true,
            priceDiscussed: true,
            nextStep: { set: false },
        });
        const result = reconcileNoContactOutcome('5977', source, logger);
        expect(result.outcome).toBe('postponed');
        expect(source.outcome).toBe('no_contact');
        expect(log).toHaveBeenCalledTimes(1);
        const line = log.mock.calls[0][0];
        expect(line).toContain('5977');
        expect(line).toContain('no_contact → postponed');
        expect(line).toContain('показ был');
    });

    it('показа не было, но цену обсуждали — тоже разговор по существу', () => {
        const { logger, log } = makeLogger();
        const result = reconcileNoContactOutcome(
            '1',
            dto({ priceDiscussed: true }),
            logger,
        );
        expect(result.outcome).toBe('postponed');
        expect(log.mock.calls[0][0]).toContain('цену обсуждали');
    });

    it('ни показа, ни разговора о цене — «без контакта» остаётся, журнал молчит', () => {
        const { logger, log } = makeLogger();
        const source = {
            ...dto({ priceDiscussed: false }),
            prices: [{ amount: 84000 }],
        } as AgentCallAnalysisDto;
        expect(reconcileNoContactOutcome('1', source, logger)).toBe(source);
        expect(isSubstantiveTalk(source)).toBe(false);
        expect(log).not.toHaveBeenCalled();
    });

    it.each(
        [
            ...CALL_REPORT_OUTCOME_CODES.filter(code => code !== 'no_contact'),
            null,
            undefined,
        ].map(code => [code]),
    )('исход %s при состоявшемся показе — без изменений', outcome => {
        const { logger, log } = makeLogger();
        const source = dto({ outcome, presentationDone: true });
        expect(reconcileNoContactOutcome('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it('повторный вызов ничего не меняет', () => {
        const { logger } = makeLogger();
        const once = reconcileNoContactOutcome(
            '1',
            dto({ presentationDone: true }),
            logger,
        );
        expect(reconcileNoContactOutcome('1', once, logger)).toBe(once);
    });
});

describe('normalizeAgentAnalysis: «без контакта» при разговоре по существу', () => {
    it.each<[string, AgentNextStepDto, CallReportOutcomeCode]>([
        ['шаг не назначен', { set: false }, 'postponed'],
        ['клиент ждёт КП', { set: true, kind: 'offer' }, 'advanced'],
        [
            'созвон с датой',
            { set: true, kind: 'callback', date: '2026-12-10' },
            'callback_dated',
        ],
    ])('показ был, %s — исход по шагу', (_name, nextStep, expected) => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '5977',
            'agent',
            dto({ presentationDone: true, nextStep }),
            logger,
        );
        expect(result.outcome).toBe(expected);
    });

    it('до нужного человека не дозвонились — «без контакта» остаётся', () => {
        const { logger } = makeLogger();
        const result = normalizeAgentAnalysis(
            '1',
            'agent',
            dto({ nextStep: { set: false } }),
            logger,
        );
        expect(result.outcome).toBe('no_contact');
    });
});
