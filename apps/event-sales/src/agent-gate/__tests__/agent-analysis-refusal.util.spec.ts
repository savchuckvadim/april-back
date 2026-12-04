import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR,
    CALL_REPORT_REFUSAL_COMPETITOR,
    CALL_REPORT_REFUSAL_PRICE,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type {
    AgentCallAnalysisDto,
    AgentObjectionDto,
    AgentPriceDto,
} from '../dto/agent-analysis-request.dto';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';
import {
    correctPriceRefusal,
    REFUSAL_CORRECTED_MARK_KEY,
} from '../services/agent-analysis-refusal.util';

/**
 * Решение владельца 04.12.2026: «у нас уже Консультант» — не «Цена».
 * Причина отказа «цена» при необсуждавшейся цене и названном конкуренте
 * поправляется кодом на «конкурент», с отметкой в разборе и строкой в
 * журнал. Цена обсуждалась, конкурента нет или причина не «цена» — разбор
 * тот же.
 */
const PRICE = CALL_REPORT_REFUSAL_PRICE;
const COMPETITOR = CALL_REPORT_REFUSAL_COMPETITOR;

const objection = (
    patch: Partial<AgentObjectionDto> = {},
): AgentObjectionDto => ({
    objection: 'У нас уже Консультант, смысла нет',
    category: 'need',
    quote: 'у нас уже Консультант',
    ...patch,
});

const price: AgentPriceDto = {
    amount: 120000,
    kind: 'list',
    quote: 'сто двадцать тысяч в год',
};

/** Холодный звонок с прода 04.12: отказ «цена», цена не обсуждалась, назван Консультант. */
const dto = (patch: Partial<AgentCallAnalysisDto> = {}): AgentCallAnalysisDto =>
    ({
        callType: 'cold',
        summary: 'Клиент перешёл на Консультант Плюс.',
        presentationDone: false,
        refusalCategory: PRICE,
        refusalReason: 'Уже перешли на Консультант Плюс.',
        priceDiscussed: false,
        competitors: ['consultant'],
        objections: [objection()],
        ...patch,
    }) as AgentCallAnalysisDto;

function makeLogger() {
    const log = jest.fn<void, [string]>();
    const warn = jest.fn<void, [string]>();
    return { logger: { log, warn } as unknown as Logger, log, warn };
}

describe('correctPriceRefusal: «цена» без разговора о цене при конкуренте — «конкурент»', () => {
    it('цена не обсуждалась, конкурент в списке — «конкурент», отметка в разборе и строка в журнал', () => {
        const { logger, log } = makeLogger();
        const source = dto({ extra: { speakerLabels: true } });

        const result = correctPriceRefusal('transcription 77', source, logger);

        expect(result.refusalCategory).toBe(COMPETITOR);
        expect(result.extra).toEqual({
            speakerLabels: true,
            [REFUSAL_CORRECTED_MARK_KEY]: { from: PRICE, to: COMPETITOR },
        });
        expect(result.refusalReason).toBe(source.refusalReason);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toMatch(
            /price → competitor.*consultant.*transcription 77/,
        );
        // Исходный разбор не мутируется.
        expect(source.refusalCategory).toBe(PRICE);
        expect(source.extra).toEqual({ speakerLabels: true });
    });

    it('конкурентов в списке нет, но тема возражения «уже есть другая система» — «конкурент»', () => {
        const { logger, log } = makeLogger();

        const result = correctPriceRefusal(
            'transcription 78',
            dto({
                competitors: [],
                objections: [
                    objection({
                        topic: CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR,
                    }),
                ],
            }),
            logger,
        );

        expect(result.refusalCategory).toBe(COMPETITOR);
        expect(log.mock.calls[0][0]).toMatch(/тема возражения has_competitor/);
    });

    it('цена обсуждалась — «цена» остаётся, тот же объект', () => {
        const { logger, log } = makeLogger();
        const source = dto({ priceDiscussed: true });

        expect(correctPriceRefusal('transcription 79', source, logger)).toBe(
            source,
        );
        expect(log).not.toHaveBeenCalled();
    });

    it('цена названа (есть в ценах разбора) — цена обсуждалась, «цена» остаётся', () => {
        const { logger } = makeLogger();
        const source = dto({ prices: [price] });

        expect(correctPriceRefusal('transcription 80', source, logger)).toBe(
            source,
        );
    });

    it('признака «цена обсуждалась» нет (старый разбор) — не знаем, «цена» остаётся', () => {
        const { logger } = makeLogger();
        const source = dto({ priceDiscussed: undefined });

        expect(correctPriceRefusal('transcription 81', source, logger)).toBe(
            source,
        );
    });

    it('конкурент не назван: ни списка, ни темы — «цена» остаётся', () => {
        const { logger } = makeLogger();
        const source = dto({
            competitors: [],
            objections: [objection({ topic: 'budget_procurement' })],
        });

        expect(correctPriceRefusal('transcription 82', source, logger)).toBe(
            source,
        );
    });

    it('причина отказа не «цена» — не трогаем', () => {
        const { logger, log } = makeLogger();
        const noDecision = dto({ refusalCategory: 'no_decision' });
        const noRefusal = dto({ refusalCategory: undefined });

        expect(
            correctPriceRefusal('transcription 83', noDecision, logger),
        ).toBe(noDecision);
        expect(correctPriceRefusal('transcription 83', noRefusal, logger)).toBe(
            noRefusal,
        );
        expect(log).not.toHaveBeenCalled();
    });

    it('повторный вызов ничего не меняет', () => {
        const { logger, log } = makeLogger();
        const once = correctPriceRefusal('transcription 84', dto(), logger);

        expect(correctPriceRefusal('transcription 84', once, logger)).toBe(
            once,
        );
        expect(log).toHaveBeenCalledTimes(1);
    });
});

describe('normalizeAgentAnalysis: поправка отказа на всех путях записи', () => {
    it('приём разбора ставит «конкурент» и отметку', () => {
        const { logger } = makeLogger();

        const result = normalizeAgentAnalysis('tr-1', 'agent', dto(), logger);

        expect(result.refusalCategory).toBe(COMPETITOR);
        expect(result.extra?.[REFUSAL_CORRECTED_MARK_KEY]).toEqual({
            from: PRICE,
            to: COMPETITOR,
        });
    });

    it('цена обсуждалась — приём оставляет «цена» и не ставит отметку', () => {
        const { logger } = makeLogger();

        const result = normalizeAgentAnalysis(
            'tr-2',
            'agent',
            dto({ priceDiscussed: true }),
            logger,
        );

        expect(result.refusalCategory).toBe(PRICE);
        expect(result.extra?.[REFUSAL_CORRECTED_MARK_KEY]).toBeUndefined();
    });
});
