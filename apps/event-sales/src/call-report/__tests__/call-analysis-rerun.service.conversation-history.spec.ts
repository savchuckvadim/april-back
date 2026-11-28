import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { renderPassportForPrompt } from '../services/call-context-render.util';
import { singleSourceOf } from '../conversation/conversation-source.util';
import {
    quoteRows,
    restoredConversation,
} from '../conversation/__tests__/conversation-rerun.fixture';
import { historyItem, makePassport } from './call-context-passport.fixture';

/**
 * Повторный разбор по разговору: паспорт для задания модели — без записей
 * своего разговора в истории прошлых звонков; одиночная запись и разбор без
 * блока разговора — паспорт как есть.
 */

const [, MAIN_ROW] = quoteRows();
const restored = restoredConversation();
const CONVERSATION_SOURCE = { conversation: restored.block, callType: 'cold' };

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

function makeService(
    passport: ReturnType<typeof makePassport>,
    restoredSource = restored.source,
) {
    const focusAnalysis = {
        run: jest.fn().mockResolvedValue({ callType: 'cold', summary: 'итог' }),
    };
    const contextBuilder = {
        build: jest.fn().mockResolvedValue(passport),
        renderForPrompt: jest.fn(renderPassportForPrompt),
    };
    const service = new CallAnalysisRerunService(
        { findPipelineById: jest.fn().mockResolvedValue(MAIN_ROW) } as never,
        focusAnalysis as never,
        contextBuilder as never,
        { resolvePricing: jest.fn().mockResolvedValue(1) } as never,
        { restore: jest.fn().mockResolvedValue(restoredSource) } as never,
    );
    const promptOf = (): string =>
        (focusAnalysis.run.mock.calls[0] as string[])[3];

    return { service, contextBuilder, promptOf };
}

describe('CallAnalysisRerunService: история паспорта разговора', () => {
    it('разговор: в задании нет резюме ранних записей, история добрана до трёх из запаса', async () => {
        const { service, promptOf } = makeService(passportWithOwnRecords());

        await service.rerun({
            transcriptionId: '2',
            source: CONVERSATION_SOURCE,
            model: null,
        });

        expect(promptOf()).not.toContain('Резюме ранней записи');
        expect(promptOf()).toContain('Резюме прошлого звонка девять');
        expect(promptOf()).toContain('Резюме прошлого звонка восемь');
        expect(promptOf()).toContain('Резюме прошлого звонка семь');
    });

    it('одиночная запись (у разбора-источника нет блока): паспорт как есть, тот же текст', async () => {
        const passport = passportWithOwnRecords();
        const { service, contextBuilder, promptOf } = makeService(passport);

        await service.rerun({
            transcriptionId: '2',
            source: { callType: 'cold' },
            model: null,
        });

        expect(contextBuilder.renderForPrompt.mock.calls[0][0]).toBe(passport);
        expect(promptOf()).toBe(renderPassportForPrompt(passport));
    });

    it('записи состава не нашлись (откат к одиночной): паспорт как есть', async () => {
        const passport = passportWithOwnRecords();
        const { service, contextBuilder, promptOf } = makeService(
            passport,
            singleSourceOf(MAIN_ROW),
        );

        await service.rerun({
            transcriptionId: '2',
            source: CONVERSATION_SOURCE,
            model: null,
        });

        expect(contextBuilder.renderForPrompt.mock.calls[0][0]).toBe(passport);
        expect(promptOf()).toContain('Резюме ранней записи два');
    });

    it('разговор, паспорт из кэша без номеров и запаса: текст задания прежний', async () => {
        const passport = makePassport({
            history: [historyItem(undefined, 'Резюме звонка без номера')],
        });
        const { service, contextBuilder, promptOf } = makeService(passport);

        await service.rerun({
            transcriptionId: '2',
            source: CONVERSATION_SOURCE,
            model: null,
        });

        expect(contextBuilder.renderForPrompt.mock.calls[0][0]).toBe(passport);
        expect(promptOf()).toBe(renderPassportForPrompt(passport));
    });
});
