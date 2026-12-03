import { CallReportSmartItemInput } from '../services/call-report-smart-writer.types';
import { CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT } from '../services/call-report-smart-writer.const';
import {
    CHECKLIST_BOOL_KEYS,
    CHECKLIST_TEXT_KEYS,
    fieldsOf,
} from './fixtures/smart-fields.fixture';

/**
 * «Не трогать» и «снять» в полях карточки разбора (03.12.2026): при
 * переразборе в существующую карточку поле, которое новый разбор оставил
 * пустым (null — снято правилом, «не оценено»), оставалось со значением
 * прошлого разбора. Теперь null при обновлении снимает поле, undefined —
 * не трогает, а создание новой карточки null не пишет.
 */

/** Все показатели разбора, которые правила делают «не оценено», — null. */
const UNASSESSED: Partial<CallReportSmartItemInput> = {
    needsFound: null,
    hvostDone: null,
    hvostAnalysis: null,
    hvostSteps: null,
    fiveKDone: null,
    fiveKAnalysis: null,
    fiveKItems: null,
    sections: [
        {
            section: 'NEEDS',
            relevance: 0,
            score: null,
            analysis: null,
            advice: null,
        },
    ],
};

/** Как они снимаются в существующей карточке: boolean → 0, текст и число → ''. */
const RESETS: Readonly<Record<string, 0 | ''>> = {
    ...Object.fromEntries(CHECKLIST_BOOL_KEYS.map(key => [key, 0] as const)),
    ufCrm128NeedsFound: 0,
    ufCrm128NeedsScore: '',
    ufCrm128NeedsAnalysis: '',
    ufCrm128NeedsAdvice: '',
};

const NOT_ASSESSED_TEXTS: Readonly<Record<string, string>> = Object.fromEntries(
    CHECKLIST_TEXT_KEYS.map(
        key => [key, CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT] as const,
    ),
);

describe('поля карточки разбора: null — снять при обновлении', () => {
    it('существующая карточка: «не оценено» снимается — boolean 0, текст и число пусто', () => {
        expect(fieldsOf(UNASSESSED, 'update')).toMatchObject({
            ...RESETS,
            // Не оценённый чек-лист — «Не оценивался» в поле разбора.
            ...NOT_ASSESSED_TEXTS,
            // Актуальность — число разбора, а не «нет показателя».
            ufCrm128NeedsRelevance: 0,
        });
    });

    it('новая карточка: null не пишется — запрос как у входа без этих полей, плюс «Не оценивался»', () => {
        const created = fieldsOf(UNASSESSED, 'create');
        Object.keys(RESETS).forEach(key =>
            expect(created).not.toHaveProperty(key),
        );
        expect(created).toEqual({
            ...fieldsOf(
                { sections: [{ section: 'NEEDS', relevance: 0 }] },
                'create',
            ),
            ...NOT_ASSESSED_TEXTS,
        });
    });

    it('пункт null внутри чек-листа снимает только его; пункта нет — не трогается', () => {
        const fields = fieldsOf(
            {
                hvostSteps: { desire: true, offered: null },
                fiveKItems: { client: true, criteria: null },
            },
            'update',
        );
        expect(fields.ufCrm128HvostDesire).toBe(1);
        expect(fields.ufCrm128HvostOffered).toBe(0);
        expect(fields.ufCrm128FiveKClient).toBe(1);
        expect(fields.ufCrm128FiveKCriteria).toBe(0);
        [
            'ufCrm128HvostPriceReaction',
            'ufCrm128HvostDecisionProcess',
            'ufCrm128HvostDecisionWay',
            'ufCrm128FiveKCompany',
            'ufCrm128FiveKColleagues',
            'ufCrm128FiveKCompetitor',
            // Итога нет во входе — текст «Не оценивался» не подставляется.
            ...CHECKLIST_TEXT_KEYS,
        ].forEach(key => expect(fields).not.toHaveProperty(key));
    });

    it('значения пишутся как раньше: false — 0, текст — текст, оценка 0 — 0', () => {
        const fields = fieldsOf(
            {
                hvostDone: false,
                hvostAnalysis: 'ЖЕЛАНИЕ — ✓',
                sections: [{ section: 'NEEDS', relevance: 0, score: 0 }],
            },
            'update',
        );
        expect(fields.ufCrm128HvostDone).toBe(0);
        expect(fields.ufCrm128HvostAnalysis).toBe('ЖЕЛАНИЕ — ✓');
        expect(fields.ufCrm128NeedsScore).toBe(0);
    });
});

describe('поля карточки разбора: поля нет во входе — не трогается', () => {
    it.each<[string, Partial<CallReportSmartItemInput>, string[]]>([
        [
            'boolean: итоги чек-листов',
            {},
            ['ufCrm128HvostDone', 'ufCrm128FiveKDone'],
        ],
        ['boolean: потребности выявлены', {}, ['ufCrm128NeedsFound']],
        [
            'пункты чек-листа: объекта нет',
            {},
            ['ufCrm128HvostDesire', 'ufCrm128FiveKCriteria'],
        ],
        [
            'пункт чек-листа: нет в объекте',
            { hvostSteps: { desire: true }, fiveKItems: { client: true } },
            ['ufCrm128HvostOffered', 'ufCrm128FiveKCompany'],
        ],
        ['текст: разборы чек-листов', {}, [...CHECKLIST_TEXT_KEYS]],
        [
            'раздел: оценка и тексты актуального раздела',
            { sections: [{ section: 'NEEDS', relevance: 60 }] },
            [
                'ufCrm128NeedsScore',
                'ufCrm128NeedsAnalysis',
                'ufCrm128NeedsAdvice',
            ],
        ],
        [
            'раздела нет во входе',
            { sections: [{ section: 'GREETING', relevance: 100, score: 8 }] },
            ['ufCrm128NeedsRelevance', 'ufCrm128NeedsScore'],
        ],
    ])('%s', (_title, input, keys) => {
        for (const mode of ['create', 'update'] as const) {
            const fields = fieldsOf(input, mode);
            keys.forEach(key => expect(fields).not.toHaveProperty(key));
        }
    });
});
