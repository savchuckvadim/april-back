import { CallFactsCatchupService } from '../services/call-facts-catchup.service';
import { renderPassportForPrompt } from '../services/call-context-render.util';
import { singleSourceOf } from '../conversation/conversation-source.util';
import {
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';
import { noLongCall } from './call-long-input.fake';
import { historyItem, makePassport } from './call-context-passport.fixture';

/**
 * Догон признаков по разговору: паспорт в задании модели — без записей
 * своего разговора в истории прошлых звонков; одиночная запись — паспорт
 * как есть.
 */

const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();
const FACTS = {
    outcome: null,
    issues: [],
    prices: [],
    upsell: {},
    selfIntro: {},
    nextStepKind: null,
    objectionTopics: [],
};
const SOURCE = { callType: 'presentation', conversation: restored.block };

/** Расшифровки 1 и 2 — записи разговора из фикстуры; 9, 8, 7 — прошлые звонки. */
const passportWithOwnRecords = () =>
    makePassport({
        history: [
            historyItem('2', 'Резюме ранней записи два'),
            historyItem('1', 'Резюме ранней записи один'),
            historyItem('9', 'Резюме прошлого звонка девять'),
        ],
        historyReserve: [
            historyItem('8', 'Резюме прошлого звонка восемь'),
            historyItem('7', 'Резюме прошлого звонка семь'),
        ],
    });

function makeDeps(
    passport: ReturnType<typeof makePassport>,
    restoredSource = restored.source,
) {
    const llm = {
        structuredCompletionWithUsage: jest.fn().mockResolvedValue({
            result: FACTS,
            usage: { promptTokens: 4, completionTokens: 1, totalTokens: 5 },
            model: 'm',
            provider: 'vibecode',
        }),
    };
    const contextBuilder = {
        build: jest.fn().mockResolvedValue(passport),
        renderForPrompt: jest.fn(renderPassportForPrompt),
    };
    const service = new CallFactsCatchupService(
        { findPipelineById: jest.fn().mockResolvedValue(MAIN_ROW) } as never,
        llm as never,
        contextBuilder as never,
        { resolvePricing: jest.fn().mockResolvedValue(1) } as never,
        noLongCall() as never,
        { restore: jest.fn().mockResolvedValue(restoredSource) } as never,
    );
    const userOf = (): string =>
        (llm.structuredCompletionWithUsage.mock.calls[0] as string[])[1];

    return { service, contextBuilder, userOf };
}

describe('CallFactsCatchupService: история паспорта разговора', () => {
    it('разговор: в задании нет резюме ранних записей, история добрана из запаса', async () => {
        const { service, userOf } = makeDeps(passportWithOwnRecords());

        await service.run({
            transcriptionId: '2',
            source: SOURCE,
            model: null,
        });

        expect(userOf()).not.toContain('Резюме ранней записи');
        expect(userOf()).toContain('Резюме прошлого звонка девять');
        expect(userOf()).toContain('Резюме прошлого звонка восемь');
        expect(userOf()).toContain('Резюме прошлого звонка семь');
    });

    it('одиночная запись (у разбора нет блока): паспорт как есть, тот же текст', async () => {
        const passport = passportWithOwnRecords();
        const { service, contextBuilder, userOf } = makeDeps(passport);

        await service.run({
            transcriptionId: '2',
            source: { callType: 'presentation' },
            model: null,
        });

        expect(contextBuilder.renderForPrompt.mock.calls[0][0]).toBe(passport);
        expect(userOf()).toContain('Резюме ранней записи два');
        expect(userOf()).not.toContain('Резюме прошлого звонка семь');
    });

    it('записи состава не нашлись (откат к одиночной): паспорт как есть', async () => {
        const passport = passportWithOwnRecords();
        const { service, contextBuilder } = makeDeps(
            passport,
            singleSourceOf(MAIN_ROW),
        );

        await service.run({
            transcriptionId: '2',
            source: SOURCE,
            model: null,
        });

        expect(contextBuilder.renderForPrompt.mock.calls[0][0]).toBe(passport);
    });
});
