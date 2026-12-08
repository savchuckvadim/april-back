import type { TranscriptSegment } from '@lib/call-lib';
import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { presentCallPage } from '../call-page.presenter';
import type { CallPageContent } from '../dto/call-page.dto';
import type {
    CallPageCheckpointDto,
    CallPageMethodologyDto,
} from '../dto/call-page-methodology.dto';

/**
 * Разбор презентации с раскладкой «от цели» (03.12.2026) — как его пишет
 * расчёт методики в `ais.user_result`: пункты с группами и бейджами,
 * названия групп и блок цели. Цель не достигнута: клиент готов, но
 * демонстрация не назначена; причины — не выяснил задачи и назвал цену.
 */
export const GOAL_SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 6,
        speaker: 'unknown',
        text: 'Стоит сто двадцать тысяч в год, если что.',
    },
    {
        startSec: 7,
        endSec: 12,
        speaker: 'unknown',
        text: 'Да, выставляйте счёт, нам подходит.',
    },
    {
        startSec: 13,
        endSec: 18,
        speaker: 'unknown',
        text: 'Итак, подведём итог нашего разговора.',
    },
];

const point = (
    code: string,
    title: string,
    status: string,
    quote: string | null,
    over: Record<string, unknown> = {},
) => ({
    code,
    title,
    status,
    mandatory: true,
    quote,
    startSec: null,
    endSec: null,
    ...over,
});

export const GOAL_CHECKPOINTS = [
    point('pres.needs', 'Выяснил рабочие задачи клиента', 'missed', null, {
        group: 'needs',
        badge: 'Задачи клиента',
    }),
    point(
        'pres.price_early',
        'Назвал цену до показа',
        'done',
        'Стоит сто двадцать тысяч в год',
        { kind: 'error', group: 'demo' },
    ),
    point('pres.demo_agreed', 'Назначил демонстрацию', 'missed', null, {
        group: 'demo',
        badge: 'Демонстрация',
    }),
    point(
        'pres.client_ready',
        'Клиент согласился на счёт',
        'done',
        'выставляйте счёт, нам подходит',
        { subject: 'client' },
    ),
    point(
        'pres.summary',
        'Подвёл итог',
        'done',
        'подведём итог нашего разговора',
        {
            group: 'closing',
        },
    ),
];

export const GOAL_OUTCOME = {
    title: 'Цель презентации',
    achieved: null,
    levels: [
        {
            code: 'max',
            title: 'Цель-максимум',
            text: 'Клиент готов к счёту',
            achieved: false,
            criteria: [
                { checkpoint: 'pres.client_ready', met: true },
                { checkpoint: 'pres.demo_agreed', met: false },
            ],
            met: 1,
            total: 2,
        },
        {
            code: 'min',
            title: 'Цель-минимум',
            achieved: false,
            criteria: [{ checkpoint: 'pres.demo_agreed', met: false }],
            met: 0,
            total: 1,
        },
    ],
    mainFailure: {
        level: 'min',
        criterion: 'pres.demo_agreed',
        text: 'Не договорился о демонстрации',
        causes: [
            { checkpoint: 'pres.needs', text: 'Не выяснил рабочие задачи' },
            { checkpoint: 'pres.price_early', text: 'Назвал цену до показа' },
        ],
        circumstances: false,
    },
};

/**
 * Критерии уровня холодного звонка «обсуждение КП без показа»: до цены не
 * дошли — оба «неприменимо».
 */
export const KP_POINTS = [
    point('kp.price', 'Назвал цену', 'not_applicable', null, {
        group: 'kp',
        mandatory: false,
    }),
    point(
        'kp.decision',
        'Выяснил, как принимается решение',
        'not_applicable',
        null,
        { group: 'kp', mandatory: false },
    ),
];

/** Уровень «обсуждение КП без показа» без итога: критерии не оценены. */
export const KP_LEVEL = {
    code: 'kp',
    title: 'Обсуждение КП без показа',
    achieved: null,
    criteria: [
        { checkpoint: 'kp.price', met: null },
        { checkpoint: 'kp.decision', met: null },
    ],
    met: 0,
    total: 2,
};

/** Разбор с подменой методики. */
export const goalAnalysis = (methodology: Record<string, unknown> = {}) => ({
    callType: 'presentation',
    summary: 'Показ без договорённости о демонстрации.',
    methodology: {
        code: 'goal-own',
        title: 'Своя',
        checkpointsDone: 2,
        checkpointsTotal: 4,
        spiralsFull: null,
        spiralsMinFull: null,
        checkpoints: GOAL_CHECKPOINTS,
        groupTitles: { needs: 'Потребности', demo: 'Демонстрация' },
        goal: GOAL_OUTCOME,
        ...methodology,
    },
});

/** Блок методики карточки по разбору; методики нет — ошибка теста. */
export function methodologyOf(analysis: unknown): CallPageMethodologyDto {
    const methodology = goalPageOf(analysis).methodology;
    if (methodology === null) throw new Error('методики нет');
    return methodology;
}

/** Строка пункта в списке по формулировке. */
export function rowOf(
    methodology: CallPageMethodologyDto,
    title: string,
): CallPageCheckpointDto {
    const row = methodology.checkpoints.find(item => item.title === title);
    if (row === undefined) throw new Error(`нет пункта «${title}»`);
    return row;
}

/** Карточка звонка по разбору. */
export function goalPageOf(analysis: unknown): CallPageContent {
    const view = readCallPageAnalysis(analysis);
    if (view === null) throw new Error('разбор не прочитан');
    return presentCallPage({
        call: {
            startedAt: new Date('2026-12-03T09:00:00.000Z'),
            durationSec: '60',
            segments: GOAL_SEGMENTS,
            text: GOAL_SEGMENTS.map(segment => segment.text).join(' '),
            hasAudio: false,
        },
        view,
        managerName: null,
        smartUrl: null,
        crmUrl: null,
    });
}
