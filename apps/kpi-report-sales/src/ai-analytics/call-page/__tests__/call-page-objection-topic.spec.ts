import type { TranscriptSegment } from '@lib/call-lib';
import {
    CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR,
    CALL_REPORT_OBJECTION_TOPIC_OTHER,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { objectionPageTitleOf } from '../call-page-titles.util';
import { presentCallPage } from '../call-page.presenter';
import type { CallPageAnalysisView } from '../call-page.types';

/**
 * Решение владельца 04.12.2026: «у нас уже Консультант» на странице звонка —
 * не «Цена». Подпись возражения — по теме («Уже есть другая система»); темы
 * нет или тема «другое» — по категории, как раньше.
 */
const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 6,
        speaker: 'unknown',
        text: 'Добрый день, компания Гарант, удобно говорить?',
    },
    {
        startSec: 7,
        endSec: 14,
        speaker: 'unknown',
        text: 'У нас уже Консультант, смысла нет.',
    },
];

const OBJECTION_TEXT = 'У нас уже Консультант, смысла нет';

const viewOf = (topic: string | null): CallPageAnalysisView => {
    const view = readCallPageAnalysis({
        callType: 'cold',
        summary: 'Клиент работает с Консультантом.',
        objections: [
            {
                objection: OBJECTION_TEXT,
                category: 'price',
                topic,
                handled: false,
                quote: 'У нас уже Консультант, смысла нет',
                startSec: 7,
                endSec: 14,
            },
        ],
    });
    if (view === null) throw new Error('разбор не прочитан');
    return view;
};

const pageOf = (topic: string | null) =>
    presentCallPage({
        call: {
            startedAt: null,
            durationSec: '14',
            segments: SEGMENTS,
            text: SEGMENTS.map(segment => segment.text).join(' '),
            hasAudio: false,
        },
        view: viewOf(topic),
        managerName: null,
        smartUrl: null,
        crmUrl: null,
    });

describe('objectionPageTitleOf: подпись возражения по теме', () => {
    it('тема есть — подпись темы, а не категории', () => {
        expect(
            objectionPageTitleOf({
                category: 'price',
                topic: CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR,
            }),
        ).toBe('Уже есть другая система');
    });

    it('тема «другое» — подпись категории', () => {
        expect(
            objectionPageTitleOf({
                category: 'price',
                topic: CALL_REPORT_OBJECTION_TOPIC_OTHER,
            }),
        ).toBe('Цена');
    });

    it('темы нет (старый разбор) — подпись категории', () => {
        expect(objectionPageTitleOf({ category: 'need', topic: null })).toBe(
            'Нет потребности / всё есть',
        );
    });

    it('чужой код темы — подпись категории, кода людям не показываем', () => {
        expect(
            objectionPageTitleOf({ category: 'timing', topic: 'weird_topic' }),
        ).toBe('Сроки / не сейчас');
    });

    it('тема есть, категории нет — подпись темы', () => {
        expect(
            objectionPageTitleOf({
                category: null,
                topic: CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR,
            }),
        ).toBe('Уже есть другая система');
    });
});

describe('страница звонка: возражение подписано темой', () => {
    it('тема «уже есть другая система» — в карточке возражения и в метке подсветки', () => {
        const page = pageOf(CALL_REPORT_OBJECTION_TOPIC_HAS_COMPETITOR);

        expect(page.objections[0].categoryTitle).toBe(
            'Уже есть другая система',
        );
        expect(
            page.highlights.find(item => item.kind === 'objection')?.label,
        ).toBe(`Уже есть другая система: ${OBJECTION_TEXT}`);
    });

    it('тема «другое» — подпись категории, как раньше', () => {
        const page = pageOf(CALL_REPORT_OBJECTION_TOPIC_OTHER);

        expect(page.objections[0].categoryTitle).toBe('Цена');
        expect(
            page.highlights.find(item => item.kind === 'objection')?.label,
        ).toBe(`Цена: ${OBJECTION_TEXT}`);
    });

    it('темы нет — подпись категории, как раньше', () => {
        const page = pageOf(null);

        expect(page.objections[0].categoryTitle).toBe('Цена');
        expect(
            page.highlights.find(item => item.kind === 'objection')?.label,
        ).toBe(`Цена: ${OBJECTION_TEXT}`);
    });
});
