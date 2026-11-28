import { Logger } from '@nestjs/common';
import {
    callArgs,
    conversationRows,
    makeResolution,
} from '../conversation/__tests__/conversation-analysis.fixture';
import { renderPassportForPrompt } from '../services/call-context-render.util';
import {
    makeDeps,
    makeJob,
    PAYLOAD,
    RESULT,
} from './call-report.processor.conversation.fixture';
import { historyItem, makePassport } from './call-context-passport.fixture';

/**
 * Процессор: паспорт для задания модели главной записи разговора — без
 * ранних записей своего разговора в истории прошлых звонков (их пометка
 * ставится после разбора, а паспорт собран раньше). Одиночная запись и
 * паспорт из кэша без номеров расшифровок — текст задания прежний.
 */

/** Ранние записи разговора (расшифровки 1 и 2 в фикстуре) и три прошлых звонка. */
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

/** Процессор, у которого паспорт рисуется настоящим текстом промпта. */
function makeRealRender(
    passport: ReturnType<typeof makePassport>,
    conversation: boolean,
) {
    const deps = makeDeps(true, passport);
    deps.contextBuilder.renderForPrompt.mockImplementation(
        renderPassportForPrompt,
    );
    deps.pipeline.executeAnalyze.mockResolvedValue({
        ...RESULT,
        ...(conversation
            ? { conversation: makeResolution(conversationRows(2)) }
            : {}),
    });

    return deps;
}

/** Паспорт, который попал в рисование задания (тот же объект или копия). */
const renderedPassport = (deps: ReturnType<typeof makeRealRender>): unknown =>
    callArgs(deps.contextBuilder.renderForPrompt)[0];

/** Паспортный блок, с которым фокус-разбор вызван (четвёртый аргумент). */
const promptOf = (deps: ReturnType<typeof makeRealRender>): string =>
    String(callArgs(deps.focusAnalysis.runWithOutcome)[3]);

describe('CallReportProcessor.handleAnalyze: история паспорта главной записи', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('главная запись: в задании нет резюме её ранних записей, история добрана до трёх из запаса', async () => {
        const deps = makeRealRender(passportWithOwnRecords(), true);

        await deps.processor.handleAnalyze(makeJob(PAYLOAD));

        const prompt = promptOf(deps);
        expect(prompt).not.toContain('Резюме ранней записи');
        expect(prompt).toContain('Резюме прошлого звонка девять');
        expect(prompt).toContain('Резюме прошлого звонка восемь');
        expect(prompt).toContain('Резюме прошлого звонка семь');
    });

    it('паспорт, который вернул построитель (и лежит в кэше), не меняется', async () => {
        const passport = passportWithOwnRecords();
        const deps = makeRealRender(passport, true);

        await deps.processor.handleAnalyze(makeJob(PAYLOAD));

        expect(passport.history).toHaveLength(3);
        expect(passport.historyReserve).toHaveLength(2);
        expect(passport.history[0].resume).toBe('Резюме ранней записи два');
    });

    it('одиночная запись: паспорт уходит в задание как есть — те же объект и текст', async () => {
        const passport = passportWithOwnRecords();
        const deps = makeRealRender(passport, false);

        await deps.processor.handleAnalyze(makeJob(PAYLOAD));

        expect(deps.contextBuilder.renderForPrompt).toHaveBeenCalledTimes(1);
        expect(renderedPassport(deps)).toBe(passport);
        expect(promptOf(deps)).toBe(renderPassportForPrompt(passport));
        expect(promptOf(deps)).toContain('Резюме ранней записи два');
        expect(promptOf(deps)).not.toContain('Резюме прошлого звонка семь');
    });

    it('главная запись, паспорт из кэша без номеров и запаса: текст задания прежний', async () => {
        const passport = makePassport({
            history: [
                historyItem(undefined, 'Резюме звонка без номера один'),
                historyItem(undefined, 'Резюме звонка без номера два'),
            ],
        });
        const deps = makeRealRender(passport, true);

        await deps.processor.handleAnalyze(makeJob(PAYLOAD));

        expect(renderedPassport(deps)).toBe(passport);
        expect(promptOf(deps)).toBe(renderPassportForPrompt(passport));
    });

    it('в истории нет записей разговора: паспорт уходит как есть', async () => {
        const passport = makePassport({
            history: [historyItem('9', 'Резюме прошлого звонка девять')],
            historyReserve: [historyItem('8', 'Резюме прошлого звонка восемь')],
        });
        const deps = makeRealRender(passport, true);

        await deps.processor.handleAnalyze(makeJob(PAYLOAD));

        expect(renderedPassport(deps)).toBe(passport);
        expect(promptOf(deps)).not.toContain('Резюме прошлого звонка восемь');
    });
});
