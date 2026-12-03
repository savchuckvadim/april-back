import { Logger } from '@nestjs/common';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { analysisRulesTypeShiftNotes } from '../analysis-rules/analysis-rules.util';
import { CALL_COLD_DEMO_BLOCK } from '../contracts/call-cold-demo.contract';
import {
    makeFocusService,
    persisted,
    RULES_DOMAIN,
} from './analysis-rules.fixture';
import { runRulesStage } from './analysis-rules.stage.fixture';

/**
 * Правило холодного звонка применяется к разбору ЦЕЛИКОМ или никак
 * (ревью 03.12.2026): блок правила был в задании (метка `rulesTag` →
 * `versions.rules`) И окончательный тип — из перечня правила. Синтез может
 * уточнить тип после фокус-разбора:
 * - А: задание «холодный» (блок был), синтез → «презентация» — ничего не
 *   обнуляется, строка в журнал;
 * - Б: задание «другое» (блока не было), синтез → «холодный» — ничего не
 *   обнуляется, строка в журнал;
 * - В: определение типа выключено — блока в задании нет никогда, страховка
 *   не срабатывает.
 */

const TAG = 'cold-demo@1';
const RULES = { analysisRules: ['cold_demo'] };

/** Ответ фокус-разбора: модель оценила потребности и отметила «не выявлены». */
const focusAnswer = (patch: Record<string, unknown>) => ({
    score: 6,
    needsFound: false,
    sections: [
        { section: 'GREETING', relevance: 100, score: 8 },
        { section: 'NEEDS', relevance: 60, score: 3 },
    ],
    ...patch,
});

const runStage = (
    classified: { callType: string | null; classifyConfidence?: number },
    analysis: Record<string, unknown>,
) => runRulesStage(classified, analysis, RULES.analysisRules);

const needsOf = (dto: AgentCallAnalysisDto) =>
    dto.sections?.find(item => item.section === 'NEEDS');

describe('правило холодного звонка: тип уточнён синтезом', () => {
    let log: jest.SpyInstance;
    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const logged = (fragment: string): boolean =>
        log.mock.calls.some(([message]) => String(message).includes(fragment));

    it('контроль: задание и окончательный тип — холодный: правило применено целиком', async () => {
        const stage = runStage(
            { callType: 'cold', classifyConfidence: 0.9 },
            focusAnswer({ callType: 'cold', rulesTag: TAG }),
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(dto.versions?.rules).toBe(TAG);
        expect(needsOf(dto)).toEqual({ section: 'NEEDS', relevance: 0 });
        expect(persisted(dto)).not.toHaveProperty('needsFound');
    });

    it('А: блок был (задание «холодный»), синтез уточнил до «презентации» — ничего не обнулено, строка в журнал', async () => {
        const stage = runStage(
            { callType: 'cold', classifyConfidence: 0.3 },
            focusAnswer({
                callType: 'cold',
                callTypeRefined: 'presentation',
                rulesTag: TAG,
            }),
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(dto.callType).toBe('presentation');
        // Метка — у разбора, в задании которого блок был.
        expect(dto.versions?.rules).toBe(TAG);
        expect(needsOf(dto)).toMatchObject({ relevance: 60, score: 3 });
        expect(dto.needsFound).toBe(false);
        expect(logged('окончательный тип «presentation» вне правила')).toBe(
            true,
        );
    });

    it('Б: блока не было (задание «другое»), синтез уточнил до «холодного» — ничего не обнулено, строка в журнал', async () => {
        const stage = runStage(
            { callType: 'other', classifyConfidence: 0.9 },
            focusAnswer({ callType: 'other', callTypeRefined: 'cold' }),
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(dto.callType).toBe('cold');
        expect(dto.versions).not.toHaveProperty('rules');
        expect(needsOf(dto)).toMatchObject({ relevance: 60, score: 3 });
        expect(dto.needsFound).toBe(false);
        expect(logged('блока в задании не было')).toBe(true);
    });

    it('В: определение типа выключено — блока в задании нет, метки нет; уточнённый «холодный» правило не получает', async () => {
        // Фокус-разбор без типа задания: ни блока, ни метки.
        const focus = makeFocusService({
            presentationStrictness: 'strict',
            ...RULES,
        });
        const raw = await focus.service.run(RULES_DOMAIN, 'текст', null);
        for (const call of focus.calls) {
            expect(call.system).not.toContain(CALL_COLD_DEMO_BLOCK);
        }
        expect(persisted(raw)).not.toHaveProperty('rulesTag');

        // Конвейер: классификатор промолчал, синтез сказал «холодный».
        const stage = runStage(
            { callType: null },
            focusAnswer({ callType: 'other', callTypeRefined: 'cold' }),
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(dto.callType).toBe('cold');
        expect(needsOf(dto)).toMatchObject({ relevance: 60 });
        expect(dto.needsFound).toBe(false);
        expect(logged('тип задания «—»')).toBe(true);
    });
});

describe('analysisRulesTypeShiftNotes', () => {
    it('расхождений нет — пусто; правила выключены — пусто', () => {
        expect(
            analysisRulesTypeShiftNotes({
                rules: ['cold_demo'],
                rulesTag: TAG,
                taskCallType: 'cold',
                finalCallType: 'call',
            }),
        ).toEqual([]);
        expect(
            analysisRulesTypeShiftNotes({
                rules: [],
                rulesTag: null,
                taskCallType: 'other',
                finalCallType: 'cold',
            }),
        ).toEqual([]);
        expect(
            analysisRulesTypeShiftNotes({
                rules: undefined,
                rulesTag: undefined,
                taskCallType: 'presentation',
                finalCallType: 'presentation',
            }),
        ).toEqual([]);
    });
});
