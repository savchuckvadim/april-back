import { CallReportSmartItemInput } from '../services/call-report-smart-writer.types';
import {
    CHECKLIST_BOOL_KEYS,
    CHECKLIST_TEXT_KEYS,
    fieldsOf,
    withoutTitle,
} from './fixtures/smart-fields.fixture';

/**
 * Обновление карточки без показателей «не оценено» пишет то же, что
 * создание (03.12.2026): дописывающие проходы с неполным входом не
 * получают ни одного нового ключа, полный разбор презентации — прежние
 * значения. Снимать поля может только null во входе.
 */

/** Ключи, которые снимаются или получают «Не оценивался» в существующей карточке. */
const RESETTABLE_KEYS = [
    ...CHECKLIST_BOOL_KEYS,
    ...CHECKLIST_TEXT_KEYS,
    'ufCrm128NeedsFound',
    'ufCrm128NeedsScore',
    'ufCrm128NeedsAnalysis',
    'ufCrm128NeedsAdvice',
];

describe('поля карточки разбора: обновление без «не оценено» — как создание', () => {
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
            RESETTABLE_KEYS.forEach(key =>
                expect(updated).not.toHaveProperty(key),
            );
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
            ufCrm128FiveKAnalysis: 'КЛИЕНТ — юрист',
            ufCrm128ScriptCompliance: 85,
            ufCrm128NeedsScore: 7,
        });
    });
});
