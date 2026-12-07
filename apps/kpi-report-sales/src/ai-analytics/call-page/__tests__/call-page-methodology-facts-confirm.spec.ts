import { CORE_CAPS } from '@lib/call-lib/call-report/methodology/core-caps.const';
import { evaluateMethodology } from '@lib/call-lib/call-report/methodology/methodology-evaluate';
import type { MethodologyCheckpointFacts } from '@lib/call-lib/call-report/methodology/methodology-facts.types';
import type {
    Methodology,
    MethodologyCheckpoint,
} from '@lib/call-lib/call-report/methodology/methodology.types';
import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { presentCallPage } from '../call-page.presenter';

/**
 * Страница звонка после снятия спора фактами разбора (07.12.2026,
 * garantservisvoronezh): «Назначил демонстрацию» — «выполнен», цитата одна
 * пункт не доказывает (quote_not_proving), а следующий шаг — показ со
 * временем. Итог методики считает тот же evaluateMethodology, что у
 * разбора; страница пункт показывает обычным «Выполнен».
 */

const DEMO = 'cold.demo_set';

const DEMO_FACTS: MethodologyCheckpointFacts = {
    confirm: [
        { op: 'is', field: 'nextStepSet', value: true },
        { op: 'is', field: 'nextStepKind', value: 'presentation' },
        { op: 'is', field: 'nextStepHasWhen', value: true },
    ],
};

const NEXT_STEP = {
    set: true,
    kind: 'presentation',
    date: 'в среду',
    time: 'в первой половине дня',
};

const methodologyOf = (withFacts: boolean): Methodology => {
    const demo: MethodologyCheckpoint = {
        code: DEMO,
        title: 'Назначил демонстрацию на конкретные день и время',
        types: ['cold'],
        evidence: 'quote',
        mandatory: true,
        ...(withFacts ? { facts: DEMO_FACTS } : {}),
    };
    return {
        code: 'cold-goal',
        title: 'От цели',
        version: '1.0.0',
        types: ['cold'],
        principles: [],
        checkpoints: [demo],
        caps: [],
        spirals: { enabled: false, minFull: 0, types: [] },
    };
};

/** Разбор, как его хранит запись: итог методики посчитан кодом. */
const analysisOf = (withFacts: boolean) => ({
    callType: 'cold',
    summary: 'Холодный звонок.',
    nextStep: NEXT_STEP,
    methodology: evaluateMethodology({
        view: { callType: 'cold', sections: [], nextStep: NEXT_STEP },
        methodology: methodologyOf(withFacts),
        pass: {
            checkpoints: [
                {
                    code: DEMO,
                    status: 'done',
                    quote: 'А может я вас в среду наберу?',
                    startSec: null,
                    endSec: null,
                },
            ],
            spirals: null,
        },
        coreCaps: CORE_CAPS,
        norms: {},
        verification: { disputes: { [DEMO]: ['quote_not_proving'] } },
    }).methodology,
});

const pageOf = (analysis: unknown) => {
    const view = readCallPageAnalysis(analysis);
    if (view === null) throw new Error('разбор не прочитан');
    return presentCallPage({
        call: {
            startedAt: new Date('2026-12-07T09:00:00.000Z'),
            durationSec: '60',
            segments: [],
            text: '',
            hasAudio: false,
        },
        view,
        managerName: null,
        smartUrl: null,
        crmUrl: null,
    });
};

describe('страница звонка: спор «цитата не доказывает пункт» снят фактами', () => {
    it('пункт — «Выполнен», без пометки спора и причин', () => {
        const page = pageOf(analysisOf(true));
        const point = page.methodology?.checkpoints[0];
        expect(point).toMatchObject({
            status: 'done',
            statusTitle: 'Выполнен',
            tone: 'good',
        });
        expect(point?.disputed).toBeUndefined();
        expect(point?.disputeReasons).toBeUndefined();
        expect(point?.disputeTitles).toBeUndefined();
        expect(page.methodology?.checkpointsDisputed).toBeUndefined();
        expect(page.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
        });
    });

    it('без поля facts — «Спорно: цитата не доказывает пункт»', () => {
        const page = pageOf(analysisOf(false));
        expect(page.methodology?.checkpoints[0]).toMatchObject({
            statusTitle: 'Спорно',
            disputed: true,
            disputeReasons: ['quote_not_proving'],
            disputeTitles: ['Цитата не доказывает пункт'],
        });
        expect(page.methodology?.checkpointsDisputed).toBe(1);
    });
});
