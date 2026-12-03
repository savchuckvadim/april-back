import { CALL_PAGE_FACT_LABELS } from '../../call-page/call-page.const';
import type { CallPageLeadViewDto } from '../../call-page/dto/call-page-lead.dto';
import type { CallPageHighlightDto } from '../../call-page/dto/call-page-parts.dto';
import type { CallPageContent } from '../../call-page/dto/call-page.dto';

/** Подсветка места разбора без бейджа (вид и окраска — по вызову). */
const mark = (
    id: string,
    kind: CallPageHighlightDto['kind'],
    tone: CallPageHighlightDto['tone'],
    segment: number,
): CallPageHighlightDto => ({
    id,
    kind,
    kindTitle: kind,
    label: `Место ${id}`,
    tone,
    quote: `цитата ${id}`,
    note: null,
    segmentIndexes: [segment],
    startSec: segment * 10,
});

/** Пометка о неполном разборе, как её пишет presenter. */
export const INCOMPLETE_NOTE =
    'Разбор неполный: часть ещё дозаполняется, оценка и разделы могут измениться.';

/** Пояснение к сигналу «Ошибки менеджера» с оценкой раздела. */
export const SIGNAL_NOTE = '«Презентация под потребности» — 3 из 10';

/**
 * Карточка звонка со всем, что умеет скрывать вид разбора: оценки,
 * рекомендации, пометка о неполном разборе, три раздела (полный; только
 * оценка, совет и фразы; только оценка), «Продвижение сделки», оба
 * чек-листа с местами и строками по пунктам, сверка по ним, потребность с
 * местом, методика со счётчиками, сигнал «Ошибки менеджера» с оценкой в
 * пояснении.
 */
export function fullPage(): CallPageContent {
    return {
        call: {
            managerName: 'Иванова Ирина',
            startedAt: '2026-11-12T09:41:00.000Z',
            durationSec: 412,
            callTypeTitle: 'Презентация',
            callTypeReason: 'Показ системы.',
            hasAudio: true,
            smartUrl: null,
            crmUrl: null,
        },
        score: {
            score: 6,
            weightedScore: 58,
            scriptCompliance: 70,
            explanation: 'Хороший контакт, но нет выгод.',
            coachingTitle: 'Срочно на разбор',
            incompleteNote: INCOMPLETE_NOTE,
        },
        summary: 'Клиент согласился на доступ.',
        recommendations: ['Выяснять причину возражения.'],
        employeeRecommendations: 'Потренировать связку «свойство — выгода».',
        facts: [
            {
                label: 'Результат звонка',
                value: 'Продвинулся',
                tone: 'good',
                highlightId: null,
                items: [],
                lines: [],
            },
            {
                label: 'Потребности',
                value: 'отчётность',
                tone: 'good',
                highlightId: null,
                items: [
                    {
                        label: 'отчётность',
                        tone: 'good',
                        highlightId: 'need-1',
                    },
                ],
                lines: [],
            },
            {
                label: CALL_PAGE_FACT_LABELS.dealProgress,
                value: '4 из 5. Новый → Показ. Клиент согласился.',
                tone: 'good',
                highlightId: null,
                items: [],
                lines: [],
            },
            {
                label: CALL_PAGE_FACT_LABELS.hvost,
                value: 'выполнен.\n1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ желание есть',
                tone: 'good',
                highlightId: null,
                items: [
                    {
                        label: 'Желание работать',
                        tone: 'good',
                        highlightId: 'hvost-1',
                    },
                ],
                lines: [
                    { text: 'выполнен.', tone: 'good' },
                    {
                        text: '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ желание есть',
                        tone: 'good',
                    },
                ],
            },
            {
                label: CALL_PAGE_FACT_LABELS.fiveK,
                value: 'не выполнен.\nКЛИЕНТ — юрист\nКОЛЛЕГИ — не выяснено',
                tone: 'bad',
                highlightId: null,
                items: [
                    { label: 'Клиент', tone: 'good', highlightId: 'five_k-1' },
                ],
                lines: [
                    { text: 'не выполнен.', tone: 'bad' },
                    { text: 'КЛИЕНТ — юрист', tone: 'good' },
                    { text: 'КОЛЛЕГИ — не выяснено', tone: 'bad' },
                ],
            },
            {
                label: CALL_PAGE_FACT_LABELS.reportComparison,
                value: 'В отчёте «хвост» отмечен, в разговоре — нет.',
                tone: 'neutral',
                highlightId: null,
                items: [],
                lines: [],
            },
        ],
        sections: [
            {
                title: 'Выявление потребностей',
                score: 4,
                analysis: 'Спросил только про отчётность.',
                asWas: 'а что у вас с отчётностью?',
                weaknesses: 'Один вопрос.',
                advice: 'Спросить про коллег.',
                alternatives: ['«Кто ещё работает с отчётами?»'],
                quote: 'а что у вас с отчётностью?',
                highlightId: 'section-1',
            },
            {
                title: 'Презентация',
                score: 8,
                analysis: null,
                asWas: null,
                weaknesses: null,
                advice: 'Назвать выгоду.',
                alternatives: ['«Это сэкономит вам час в день»'],
                quote: null,
                highlightId: null,
            },
            {
                title: 'Завершение разговора',
                score: 7,
                analysis: null,
                asWas: null,
                weaknesses: null,
                advice: null,
                alternatives: [],
                quote: 'созвонимся в четверг',
                highlightId: 'section-2',
            },
        ],
        objections: [
            {
                text: 'Дорого',
                categoryTitle: 'Цена',
                handled: false,
                handling: 'Предложил скидку.',
                quote: 'это дорого',
                outcomeTitle: null,
                highlightId: 'objection-1',
            },
        ],
        methodology: {
            title: 'Методика Полянского',
            checkpointsDone: 1,
            checkpointsTotal: 2,
            spiralsNote:
                'Полных связок «потребность — свойство — выгода» в показе: 1 из 3 нужных',
            checkpoints: [
                {
                    title: 'Представился',
                    status: 'done',
                    statusTitle: 'Выполнен',
                    tone: 'good',
                    mandatory: true,
                    quote: 'это Ирина',
                    highlightId: 'methodology-1',
                },
                {
                    title: 'Выявил потребность',
                    status: 'missed',
                    statusTitle: 'Пропущен',
                    tone: 'bad',
                    mandatory: true,
                    quote: null,
                    highlightId: null,
                },
            ],
        },
        transcript: [
            {
                index: 0,
                startSec: 0,
                endSec: 6,
                speaker: 'manager',
                text: 'Добрый день, это Ирина.',
            },
        ],
        transcriptTimed: true,
        highlights: [
            {
                ...mark('signal-1', 'signal', 'bad', 0),
                note: SIGNAL_NOTE,
            },
            mark('objection-1', 'objection', 'bad', 0),
            mark('methodology-1', 'methodology', 'good', 0),
        ],
        sectionHighlights: [
            mark('section-1', 'section', 'bad', 1),
            mark('section-2', 'section', 'good', 2),
            mark('need-1', 'need', 'good', 3),
            mark('hvost-1', 'hvost', 'good', 4),
            mark('five_k-1', 'five_k', 'good', 5),
        ],
    };
}

/** Блок отзывов руководителей: мой и коллеги, с оценками. */
export function leadView(): CallPageLeadViewDto {
    const review = {
        authorName: 'Петров Пётр',
        authorRole: 'leader' as const,
        agree: false,
        leaderScore: 4,
        aiScore: 6.4,
        items: [],
        comment: 'Оценка завышена',
        createdAt: '2026-11-19T08:00:00.000Z',
    };
    return {
        viewer: {
            name: 'Петров Пётр',
            role: 'leader',
            canReview: true,
            expiresAt: '2026-11-26T08:00:00.000Z',
        },
        mine: review,
        colleagues: [{ ...review, authorName: 'Сидоров Иван', agree: true }],
    };
}
