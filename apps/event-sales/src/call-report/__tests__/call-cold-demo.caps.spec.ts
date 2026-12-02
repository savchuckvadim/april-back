import { Logger } from '@nestjs/common';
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
 * (презентация не выше 6) без правила срезают, с правилом — молчат.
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
