import { Logger } from '@nestjs/common';
import { buildCallReportSmartFields } from '../services/call-report-smart-fields.builder';
import { CallReportSmartInfo } from '../services/call-report-smart-resolver.service';
import { CallReportSmartItemInput } from '../services/call-report-smart-writer.types';

/**
 * «Не трогать» и «снять» в полях карточки разбора (03.12.2026): при
 * переразборе в существующую карточку поле, которое новый разбор оставил
 * пустым (null — снято правилом, «не оценено»), оставалось со значением
 * прошлого разбора. Теперь null при обновлении снимает поле, undefined —
 * не трогает, а создание новой карточки не меняется.
 */
const SMART_INFO: CallReportSmartInfo = {
    entityTypeId: 1056,
    typeId: 128,
    ufKeyByCode: {},
    enumItems: {
        CALL_TYPE: { presentation: 51, cold: 50 },
        KPI_ITEM_STATUS: { confirmed: 60 },
        HISTORY_ITEM_STATUS: { suspected: 71 },
        COACHING_PRIORITY: { urgent: 97 },
        COMPLIANCE_SEVERITY: { high: 98 },
    },
};

const logger = { log: jest.fn(), warn: jest.fn() } as unknown as Logger;

type Mode = 'create' | 'update';

const fieldsOf = (
    input: Partial<CallReportSmartItemInput>,
    mode: Mode,
): Record<string, unknown> =>
    buildCallReportSmartFields(
        { activityId: '101', ...input },
        SMART_INFO,
        logger,
        { isCreate: mode === 'create' },
    ) as Record<string, unknown>;

const withoutTitle = (
    fields: Record<string, unknown>,
): Record<string, unknown> => {
    const rest = { ...fields };
    delete rest.title;
    return rest;
};

/** Все показатели разбора, которые правила делают «не оценено», — null. */
const UNASSESSED: Partial<CallReportSmartItemInput> = {
    needsFound: null,
    hvostDone: null,
    hvostAnalysis: null,
    hvostSteps: null,
    fiveKDone: null,
    fiveKAnalysis: null,
    fiveKItems: null,
    scriptCompliance: null,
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
    ufCrm128NeedsFound: 0,
    ufCrm128HvostDone: 0,
    ufCrm128FiveKDone: 0,
    ufCrm128HvostDesire: 0,
    ufCrm128HvostOffered: 0,
    ufCrm128HvostPriceReaction: 0,
    ufCrm128HvostDecisionProcess: 0,
    ufCrm128HvostDecisionWay: 0,
    ufCrm128FiveKClient: 0,
    ufCrm128FiveKCompany: 0,
    ufCrm128FiveKColleagues: 0,
    ufCrm128FiveKCompetitor: 0,
    ufCrm128FiveKCriteria: 0,
    ufCrm128HvostAnalysis: '',
    ufCrm128FiveKAnalysis: '',
    ufCrm128ScriptCompliance: '',
    ufCrm128NeedsScore: '',
    ufCrm128NeedsAnalysis: '',
    ufCrm128NeedsAdvice: '',
};

const RESET_KEYS = Object.keys(RESETS);

describe('поля карточки разбора: null — снять при обновлении', () => {
    it('существующая карточка: все «не оценено» снимаются — boolean 0, текст и число пусто', () => {
        expect(fieldsOf(UNASSESSED, 'update')).toMatchObject({
            ...RESETS,
            // Актуальность — число разбора, а не «нет показателя».
            ufCrm128NeedsRelevance: 0,
        });
    });

    it('новая карточка: null не пишется — запрос как у входа без этих полей', () => {
        const created = fieldsOf(UNASSESSED, 'create');
        RESET_KEYS.forEach(key => expect(created).not.toHaveProperty(key));
        expect(created).toEqual(
            fieldsOf(
                { sections: [{ section: 'NEEDS', relevance: 0 }] },
                'create',
            ),
        );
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
        ].forEach(key => expect(fields).not.toHaveProperty(key));
    });

    it('значения пишутся как раньше: false — 0, процент 0 — 0, текст — текст', () => {
        const fields = fieldsOf(
            {
                hvostDone: false,
                scriptCompliance: 0,
                hvostAnalysis: 'ЖЕЛАНИЕ — ✓',
                sections: [{ section: 'NEEDS', relevance: 0, score: 2 }],
            },
            'update',
        );
        expect(fields.ufCrm128HvostDone).toBe(0);
        expect(fields.ufCrm128ScriptCompliance).toBe(0);
        expect(fields.ufCrm128HvostAnalysis).toBe('ЖЕЛАНИЕ — ✓');
        expect(fields.ufCrm128NeedsScore).toBe(2);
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
        [
            'текст: разборы чек-листов',
            {},
            ['ufCrm128HvostAnalysis', 'ufCrm128FiveKAnalysis'],
        ],
        ['число: соответствие скрипту', {}, ['ufCrm128ScriptCompliance']],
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

describe('поля карточки разбора: обновление без «не оценено» — как раньше', () => {
    /** Входы дописывающих проходов — те же поля, что передают вызовы writer'а. */
    it.each<[string, Partial<CallReportSmartItemInput>]>([
        [
            'ночной ревизор',
            {
                mainDealId: 555,
                managerId: 7,
                kpiItem: { itemId: '9001', status: 'confirmed' },
                historyItem: { itemId: '9002', status: 'suspected' },
                recommendations: 'Отправить КП',
                coachingPriority: 'urgent',
            },
        ],
        [
            'проверка по регламенту',
            {
                complianceDone: true,
                complianceSeverity: 'high',
                complianceViolations: 2,
                scriptMissed: 1,
                productFactErrors: 0,
                complianceSummary: 'Нарушения есть',
            },
        ],
        [
            'сверка причин отказа',
            {
                refusalReasonAi: 'дорого',
                refusalReasonManager: 'нет бюджета',
                refusalMismatch: true,
                refusalReasonNote: 'разные причины',
            },
        ],
        [
            'сверка с отчётом менеджера',
            {
                hvostManager: 'Хвост: отчёт',
                fiveKManager: '5К: отчёт',
                auditMismatch: false,
                auditSummary: 'Совпадает',
            },
        ],
        [
            'базовый элемент (каркас)',
            {
                mainDealId: 555,
                companyId: 33,
                callStartedAt: '2026-12-01T10:00:00Z',
                durationSec: 700,
                callType: 'cold',
                transcriptionId: '42',
                transcript: 'Алло, здравствуйте',
            },
        ],
    ])(
        '%s: запрос обновления = запрос создания, ни одного сброса',
        (_title, input) => {
            const updated = fieldsOf(input, 'update');
            expect(withoutTitle(updated)).toEqual(
                withoutTitle(fieldsOf(input, 'create')),
            );
            RESET_KEYS.forEach(key => expect(updated).not.toHaveProperty(key));
        },
    );

    it('полный разбор презентации: обновление пишет те же значения, что создание', () => {
        const presentation: Partial<CallReportSmartItemInput> = {
            callStartedAt: '2026-12-01T10:00:00Z',
            durationSec: 900,
            callType: 'presentation',
            needsFound: true,
            presentationDone: true,
            hvostDone: false,
            hvostAnalysis: 'ЖЕЛАНИЕ — ✓\nЦЕНА — ✗',
            hvostSteps: {
                desire: true,
                offered: true,
                priceReaction: false,
                decisionProcess: true,
                decisionWay: true,
            },
            fiveKDone: true,
            fiveKAnalysis: 'КЛИЕНТ — юрист',
            fiveKItems: {
                client: true,
                company: true,
                colleagues: true,
                competitor: true,
                criteria: true,
            },
            scriptCompliance: 85,
            sections: [
                { section: 'NEEDS', relevance: 80, score: 7, analysis: 'ок' },
            ],
        };
        const updated = fieldsOf(presentation, 'update');
        expect(updated).toEqual(fieldsOf(presentation, 'create'));
        expect(updated).toMatchObject({
            ufCrm128NeedsFound: 1,
            ufCrm128HvostDone: 0,
            ufCrm128HvostPriceReaction: 0,
            ufCrm128HvostDesire: 1,
            ufCrm128FiveKDone: 1,
            ufCrm128FiveKCriteria: 1,
            ufCrm128HvostAnalysis: 'ЖЕЛАНИЕ — ✓\nЦЕНА — ✗',
            ufCrm128ScriptCompliance: 85,
            ufCrm128NeedsScore: 7,
        });
    });
});
