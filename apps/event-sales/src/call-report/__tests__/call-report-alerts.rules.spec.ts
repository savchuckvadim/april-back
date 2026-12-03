import { Logger } from '@nestjs/common';
import { resolveAlertSignal } from '../services/call-report-alert-message.util';
import { runRulesStage } from './analysis-rules.stage.fixture';

/**
 * Алерт руководителю в день звонка (ревью W4, 03.12.2026): на вход — разбор
 * после страховок правил портала, как его записал приём (тип к этому
 * моменту окончательный). Иначе холодный звонок с показом и «потребности не
 * выявлены» на портале с правилом холодного звонка слал бы руководителю
 * «презентация без потребностей», хотя потребности по правилу не
 * оцениваются. Портал без правил — на вход алерта тот же объект, что ушёл в
 * приём.
 */

/** Холодный звонок: показ был, модель — «потребности не выявлены». */
const coldAnswer = (patch: Record<string, unknown> = {}) => ({
    callType: 'cold',
    score: 6,
    summary: 'Показ на холодном',
    needsFound: false,
    presentationDone: true,
    sections: [
        { section: 'NEEDS', relevance: 60, score: 3, asWas: 'сразу к показу' },
        { section: 'PRESENTATION', relevance: 80, score: 7 },
    ],
    ...patch,
});

describe('алерт руководителю в день звонка и правила разбора портала', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('портал с правилом холодного звонка: потребности «не оценивались» — сигнала «презентация без потребностей» нет', async () => {
        const stage = runRulesStage(
            { callType: 'cold', classifyConfidence: 0.9 },
            coldAnswer({ rulesTag: 'cold-demo@1' }),
            ['cold_demo'],
        );
        await stage.handle();
        const alerted = stage.alerted();

        expect(alerted.needsFound).toBeUndefined();
        expect(alerted.needsNotAssessed).toBe(true);
        expect(resolveAlertSignal(alerted)?.kind).not.toBe(
            'presentation_no_needs',
        );
        // Без страховки тот же разбор дал бы руководителю этот сигнал.
        expect(resolveAlertSignal(stage.intakeArg())?.kind).toBe(
            'presentation_no_needs',
        );
    });

    it('портал без правил: на вход алерта — тот же объект, что ушёл в приём, содержимое прежнее', async () => {
        const stage = runRulesStage(
            { callType: 'cold', classifyConfidence: 0.9 },
            coldAnswer(),
            [],
        );
        await stage.handle();

        expect(stage.alerted()).toBe(stage.intakeArg());
        expect(stage.alerted().needsFound).toBe(false);
        expect(stage.alerted()).not.toHaveProperty('needsNotAssessed');
        expect(resolveAlertSignal(stage.alerted())?.kind).toBe(
            'presentation_no_needs',
        );
    });
});
