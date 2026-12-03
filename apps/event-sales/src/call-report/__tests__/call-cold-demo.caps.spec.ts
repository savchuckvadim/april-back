import { Logger } from '@nestjs/common';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import {
    evaluateMethodologyOfDto,
    NEEDS_LINK_CORE_CAPS,
} from '../services/call-focus-methodology.util';
import { buildMethodologyPreviewResult } from '../use-cases/methodology-preview.util';
import {
    makeFocusService,
    POLYANSKY_RESOLVED,
    RULES_DOMAIN,
    RULES_FOCUS_RESPONSES,
} from './analysis-rules.fixture';

/**
 * Ограничители, завязанные на признак потребностей, при правиле холодного
 * звонка не срабатывают (ревью 03.12.2026): блок правила был в задании —
 * потребности не оценивались, факты «выявлены ли» и «сколько» для
 * ограничителей неизвестны. Методика Полянского `cold.no_diagnostics`
 * (итог холодного не выше 7) и ядро `core.presentation_without_needs`
 * (презентация не выше 6) без правила срезают, с правилом — молчат. Ядро
 * `core.presentation_without_need_link` (показ без связи с потребностями)
 * при «потребности не оценивались» тоже молчит (ревью W5г).
 */

/**
 * Холодный: модель — «потребности не выявлены», показ был, оценки высокие.
 * Собеседник и полный шаг с датой — чтобы прочие ограничители итога
 * холодного («с кем говорит», «нет даты показа») не срабатывали.
 */
const RESPONSES = {
    ...RULES_FOCUS_RESPONSES,
    call_focus_form: {
        sections: [{ section: 'GREETING', relevance: 100, score: 8 }],
        interlocutorRole: 'lpr',
    },
    call_focus_closing: {
        sections: [{ section: 'CLOSING', relevance: 80, score: 8 }],
        nextStep: {
            set: true,
            description: 'показ системы',
            date: '2026-12-10',
            time: '10:00',
            goal: 'показ системы',
            clientAction: 'подключиться к показу',
            managerAction: 'провести показ',
        },
    },
    call_focus_content: {
        sections: [
            { section: 'NEEDS', relevance: 60, score: 3 },
            { section: 'PRESENTATION', relevance: 20, score: 8 },
        ],
        needsFound: false,
        presentationDone: true,
    },
    call_focus_synthesis: { summary: 'Итог', score: 9 },
};

async function run(analysisRules: string[]) {
    const { service } = makeFocusService(
        { presentationStrictness: 'strict', analysisRules },
        { methodology: POLYANSKY_RESOLVED, responses: RESPONSES },
    );
    const dto = await service.run(RULES_DOMAIN, 'текст', 'cold');
    if (!dto) throw new Error('разбор не собрался');
    return {
        caps: (dto.capsTriggered ?? []).map(cap => cap.code),
        score: dto.score,
        presentation: dto.sections?.find(
            item => item.section === 'PRESENTATION',
        )?.score,
    };
}

describe('правило холодного звонка и ограничитель ядра «показ не связан с задачами»', () => {
    /** Звонок под показ: виток показа без связи с потребностью клиента. */
    const dto = {
        callType: 'call',
        score: 8,
        presentationDone: true,
        sections: [{ section: 'PRESENTATION', relevance: 80, score: 8 }],
    } as AgentCallAnalysisDto;
    const pass = {
        checkpoints: [],
        spirals: [
            {
                need: null,
                feature: 'поиск',
                link: null,
                benefit: 'час вместо дня',
                question: null,
                clientAnswer: null,
            },
        ],
    };
    const capsOf = (needsNotAssessed: boolean): string[] =>
        evaluateMethodologyOfDto(
            dto,
            POLYANSKY_RESOLVED,
            pass,
            null,
            undefined,
            {
                needsNotAssessed,
            },
        ).capsTriggered.map(cap => cap.code);

    it('без правила — срабатывает; потребности не оценивались — молчит', () => {
        expect(NEEDS_LINK_CORE_CAPS).toEqual([
            'core.presentation_without_need_link',
        ]);
        expect(capsOf(false)).toContain('core.presentation_without_need_link');
        expect(capsOf(true)).not.toContain(
            'core.presentation_without_need_link',
        );
    });
});

describe('проверка черновика методики — та же поправка, что у штатного разбора', () => {
    /** Готовый разбор холодного: показ был, «потребности не выявлены». */
    const analysis = (): AgentCallAnalysisDto =>
        ({
            callType: 'cold',
            score: 9,
            needsFound: false,
            presentationDone: true,
            sections: [{ section: 'PRESENTATION', relevance: 20, score: 8 }],
        }) as AgentCallAnalysisDto;
    const capsOf = (needsNotAssessed?: true): string[] =>
        buildMethodologyPreviewResult(
            analysis(),
            'cold',
            POLYANSKY_RESOLVED,
            {
                result: { checkpoints: [], spirals: null },
                model: null,
                tokens: null,
                talkRatioMax: null,
                ...(needsNotAssessed ? { needsNotAssessed } : {}),
            },
            null,
        ).capsTriggered.map(cap => cap.code);

    it('блок правила был в задании прохода — ограничители по потребностям молчат, как в бою', () => {
        expect(capsOf()).toContain('core.presentation_without_needs');
        expect(capsOf(true)).not.toContain('core.presentation_without_needs');
    });
});

describe('правило холодного звонка и ограничители по потребностям', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('без правила: «не провёл диагностику» и «презентация без потребностей» срезают оценки', async () => {
        const result = await run([]);

        expect(result.caps).toEqual(
            expect.arrayContaining([
                'cold.no_diagnostics',
                'core.presentation_without_needs',
            ]),
        );
        expect(result.score).toBe(7);
        expect(result.presentation).toBe(6);
    });

    it('с правилом: ограничители по потребностям молчат, оценки модели целы', async () => {
        const result = await run(['cold_demo']);

        expect(result.caps).not.toContain('cold.no_diagnostics');
        expect(result.caps).not.toContain('core.presentation_without_needs');
        expect(result.score).toBe(9);
        expect(result.presentation).toBe(8);
    });
});
