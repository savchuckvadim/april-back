import { Logger } from '@nestjs/common';
import { CALL_REPORT_OUTCOME_CONNECTION_LOST } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    analysisRulesTagFor,
    analysisRulesTagForType,
    renderAnalysisRulesBlock,
    renderAnalysisRulesClassifyBlock,
} from '../analysis-rules/analysis-rules.util';
import {
    CALL_CHECKLIST_LOST_BLOCK,
    CALL_CHECKLIST_LOST_RULE_VERSION,
} from '../contracts/call-checklist-connection-lost.contract';
import { CALL_COLD_DEMO_BLOCK } from '../contracts/call-cold-demo.contract';
import { PresentationAuditService } from '../services/presentation-audit.service';
import { runRulesStage } from './analysis-rules.stage.fixture';

/**
 * Правило портала «чек-листы при обрыве связи» (connection_lost, 03.12.2026):
 * блок задания — только у звонков с чек-листами «Хвост» и 5К; метка
 * `connection-lost@2` — только у разбора, в задании которого блок был;
 * страховка — одна, при приёме, на окончательном типе и когда разговор
 * прерван до результата: исход «связь прервалась» либо (версия 2,
 * 09.12.2026) клиент закончил разговор по своим обстоятельствам без
 * договорённости и без отказа. С правилом холодного звонка блоки не
 * встречаются в одном задании: их типы не пересекаются.
 */

const TAG = `connection-lost@${CALL_CHECKLIST_LOST_RULE_VERSION}`;
const BOTH = ['cold_demo', 'connection_lost'] as const;

/** Оборванная презентация: модель — «не выполнено» по пунктам после обрыва. */
const focusAnswer = (patch: Record<string, unknown>) => ({
    score: 5,
    summary: 'Показ оборвался',
    needsFound: true,
    presentationDone: true,
    outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
    hvostDone: false,
    hvostSteps: {
        desire: false,
        offered: true,
        priceReaction: false,
        decisionProcess: false,
        decisionWay: false,
    },
    fiveKDone: false,
    fiveKItems: { client: true, company: false },
    sections: [{ section: 'GREETING', relevance: 100, score: 8 }],
    ...patch,
});

describe('правило обрыва связи: блок задания и метка', () => {
    it('версия 2 (09.12.2026: клиент закончил разговор — как обрыв), метка без даты; оба правила — оба имени в порядке перечня', () => {
        expect(CALL_CHECKLIST_LOST_RULE_VERSION).toBe(2);
        expect(TAG).toBe('connection-lost@2');
        expect(analysisRulesTagFor(BOTH)).toBe('cold-demo@1,connection-lost@2');
        expect(analysisRulesTagFor(['connection_lost', 'cold_demo'])).toBe(
            'cold-demo@1,connection-lost@2',
        );
    });

    it('блок — только у звонков с чек-листами и только при включённом правиле; классификатор не трогается', () => {
        expect(
            renderAnalysisRulesBlock(['connection_lost'], 'presentation'),
        ).toBe(CALL_CHECKLIST_LOST_BLOCK);
        for (const callType of ['cold', 'call', 'decision', 'refine', null]) {
            expect(
                renderAnalysisRulesBlock(['connection_lost'], callType),
            ).toBe('');
        }
        expect(renderAnalysisRulesBlock([], 'presentation')).toBe('');
        expect(renderAnalysisRulesBlock(['cold_demo'], 'presentation')).toBe(
            '',
        );
        expect(renderAnalysisRulesClassifyBlock(BOTH)).toBe('');
    });

    it('оба правила: у каждого типа — свой блок и своя метка, вместе они не встречаются', () => {
        expect(renderAnalysisRulesBlock(BOTH, 'presentation')).toBe(
            CALL_CHECKLIST_LOST_BLOCK,
        );
        expect(renderAnalysisRulesBlock(BOTH, 'cold')).toBe(
            CALL_COLD_DEMO_BLOCK,
        );
        expect(analysisRulesTagForType(BOTH, 'presentation')).toBe(TAG);
        expect(analysisRulesTagForType(BOTH, 'cold')).toBe('cold-demo@1');
        expect(analysisRulesTagForType(BOTH, 'decision')).toBeNull();
    });

    it('смысл блока: уточняет общее правило обрыва, «не дошли» без ✗, итог «не оценён», правило важнее описания чек-листов', () => {
        const text = CALL_CHECKLIST_LOST_BLOCK.replace(/\s+/g, ' ');
        for (const phrase of [
            'Уточняет общее правило «ОБРЫВ СВЯЗИ»',
            'важнее общего описания чек-листов «Хвост» и 5К',
            'не выполненные к моменту обрыва или слов клиента о завершении, не оцениваются',
            'по ним null, а не false',
            'без ✗ и без других слов перед «не дошли»',
            'выполненные до обрыва или до слов клиента, отмечай как выполненные',
            'null, а не false. Строка вывода — последней строкой',
            'со слова «ИТОГ:»',
            '«инициатива потеряна»',
            'следующий шаг и закрытие в таком разговоре не требуй',
        ]) {
            expect(text).toContain(phrase);
        }
    });

    it('исход блок не назначает: правило — при исходе «связь прервалась» по общему правилу или когда клиент закончил разговор; договорились или отказ — не применяется (ревью Z1, 09.12.2026)', () => {
        const text = CALL_CHECKLIST_LOST_BLOCK.replace(/\s+/g, ' ');

        expect(text).not.toContain('Тогда исход разговора');
        expect(text).not.toMatch(/исход разговора — «связь прервалась»/);
        expect(text).toContain(
            'Правило действует, когда исход разговора по общему правилу — «связь прервалась»',
        );
        expect(text).toContain(
            'и до обрыва не успели ни договориться, ни получить отказ',
        );
        expect(text).toContain(
            'Правило действует и когда клиент сам закончил разговор по своим обстоятельствам («мне надо бежать», «меня вызывают»; в фактах endedBy = client)',
        );
        expect(text).toContain(
            'исход при этом обычный («отложено»), не «связь прервалась»',
        );
        expect(text).toContain(
            'Успели договориться или клиент отказал до обрыва или до слов клиента о завершении — исход по общему правилу, это правило не применяется, чек-листы — по общему описанию',
        );
        // «Перезвоните позже» без внешней причины — обычное завершение.
        expect(text).toContain(
            'Прощание, «перезвоните позже», «я подумаю», отказ без внешней причины — это обычное завершение разговора, а не обрыв и не завершение по обстоятельствам клиента',
        );
    });
});

describe('правило обрыва связи: тип уточнён синтезом', () => {
    let log: jest.SpyInstance;
    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const logged = (fragment: string): boolean =>
        log.mock.calls.some(([message]) => String(message).includes(fragment));

    it('контроль: задание и окончательный тип — презентация, исход — обрыв: чек-листы «не оценены»', async () => {
        const stage = runRulesStage(
            { callType: 'presentation', classifyConfidence: 0.9 },
            focusAnswer({ callType: 'presentation', rulesTag: TAG }),
            ['connection_lost'],
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(dto.versions?.rules).toBe(TAG);
        expect(dto.hvostDone).toBeNull();
        expect(dto.hvostSteps).toMatchObject({ desire: null, offered: true });
        expect(dto.fiveKDone).toBeNull();
    });

    it('А: блок был (презентация), синтез уточнил до «звонка по решению» — чек-листы сняты правилом показа, строка в журнал', async () => {
        const stage = runRulesStage(
            { callType: 'presentation', classifyConfidence: 0.3 },
            focusAnswer({
                callType: 'presentation',
                callTypeRefined: 'decision',
                rulesTag: TAG,
            }),
            ['connection_lost'],
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(dto.callType).toBe('decision');
        expect(dto.hvostSteps).toBeNull();
        expect(logged('окончательный тип «decision» вне правила')).toBe(true);
    });

    it('Б: блока не было (задание «звонок»), синтез уточнил до презентации — чек-листы как у модели, строка в журнал', async () => {
        const stage = runRulesStage(
            { callType: 'call', classifyConfidence: 0.4 },
            focusAnswer({ callType: 'call', callTypeRefined: 'presentation' }),
            ['connection_lost'],
        );
        await stage.handle();
        const dto = stage.accepted();

        expect(dto.callType).toBe('presentation');
        expect(dto.versions).not.toHaveProperty('rules');
        expect(dto.hvostDone).toBe(false);
        expect(dto.hvostSteps).toMatchObject({ desire: false });
        expect(logged('правило «connection-lost» включено, но блока')).toBe(
            true,
        );
    });
});

describe('сверка отчёта о презентации: «не оценено» не становится «нет»', () => {
    const digestOf = (dto: AgentCallAnalysisDto): string => {
        const service = new PresentationAuditService(
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
        );
        return service['renderAnalysisDigest'](dto);
    };

    it('итог и невыполненные к обрыву пункты — «не определялось», выполненные — «да»', () => {
        const digest = digestOf({
            callType: 'presentation',
            hvostDone: null,
            hvostSteps: {
                desire: null,
                offered: true,
                priceReaction: null,
                decisionProcess: null,
                decisionWay: null,
            },
            fiveKDone: null,
        } as AgentCallAnalysisDto);

        expect(digest).toContain('Хвост пройден: не определялось');
        expect(digest).toContain('желание: не определялось');
        expect(digest).toContain('что предложили: да');
        expect(digest).toContain('5К закрыто: не определялось');
        expect(digest).not.toContain(': нет');
    });
});
