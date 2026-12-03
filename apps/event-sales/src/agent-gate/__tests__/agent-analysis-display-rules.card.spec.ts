import { CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT } from '@lib/call-lib/call-report/services/call-report-smart-writer.const';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { prepareAgentAnalysis } from '../services/agent-analysis-prepare.util';
import { renderMethodologyComments } from '../services/agent-analysis-text-render.util';
import {
    checklistFieldsOf,
    dtoOf,
    logger,
    smartFieldsOf,
    withChecklists,
} from './agent-analysis-display.fixture';

/**
 * Поля карточки по правилам показа разбора: чек-листы только у
 * презентации, у остальных — «Не оценивался» в полях разбора и «Нет» в
 * галочках (решение владельца 03.12.2026), процент скрипта без скрипта не
 * пишется (18.11.2026), методика — подписью для людей.
 */

const NOT_ASSESSED = CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT;

const prepared = (dto: AgentCallAnalysisDto): AgentCallAnalysisDto =>
    prepareAgentAnalysis('1', 'call-report-analyzer', dto, null, logger);

describe('поля карточки по правилам показа: чек-листы «Хвост» и 5К', () => {
    beforeEach(() => jest.clearAllMocks());

    it('не презентация, новая карточка: «Не оценивался» в обоих полях разбора, галочек нет, в ленте блоков нет', () => {
        const ruled = prepared(withChecklists('decision'));
        expect(checklistFieldsOf(smartFieldsOf(ruled, 'create'))).toEqual({
            ufCrm128HvostAnalysis: NOT_ASSESSED,
            ufCrm128FiveKAnalysis: NOT_ASSESSED,
        });
        expect(renderMethodologyComments(ruled)).toEqual([]);
    });

    /**
     * Переразбор 03.12.2026: звонок был разобран как презентация («Да» в
     * пунктах «Хвоста»), новый разбор — не презентация. Значения прошлого
     * разбора в карточке снимаются: галочки → 0, разборы → «Не оценивался».
     */
    it('переразбор презентации в не презентацию: галочки 0, в полях разбора «Не оценивался»', () => {
        const fields = smartFieldsOf(
            prepared(withChecklists('decision')),
            'update',
        );
        expect(checklistFieldsOf(fields)).toEqual({
            ufCrm128HvostDone: 0,
            ufCrm128HvostAnalysis: NOT_ASSESSED,
            ufCrm128HvostDesire: 0,
            ufCrm128HvostOffered: 0,
            ufCrm128HvostPriceReaction: 0,
            ufCrm128HvostDecisionProcess: 0,
            ufCrm128HvostDecisionWay: 0,
            ufCrm128FiveKDone: 0,
            ufCrm128FiveKAnalysis: NOT_ASSESSED,
            ufCrm128FiveKClient: 0,
            ufCrm128FiveKCompany: 0,
            ufCrm128FiveKColleagues: 0,
            ufCrm128FiveKCompetitor: 0,
            ufCrm128FiveKCriteria: 0,
        });
    });

    it('презентация с оценкой — значения модели как раньше, обновление = создание', () => {
        const ruled = prepared(withChecklists('presentation'));
        const fields = smartFieldsOf(ruled, 'update');
        expect(checklistFieldsOf(fields)).toEqual(
            checklistFieldsOf(smartFieldsOf(ruled, 'create')),
        );
        expect(fields.ufCrm128HvostDone).toBe(1);
        expect(fields.ufCrm128FiveKDone).toBe(0);
        expect(fields.ufCrm128HvostDesire).toBe(1);
        expect(fields.ufCrm128FiveKColleagues).toBe(0);
        expect(fields.ufCrm128HvostAnalysis).toContain('ЖЕЛАНИЕ РАБОТАТЬ');
        expect(fields.ufCrm128FiveKAnalysis).toContain('КЛИЕНТ');
        const comments = renderMethodologyComments(ruled);
        expect(comments).toHaveLength(2);
        expect(comments[0]).toContain('Хвост');
        expect(comments[1]).toContain('5К');
    });
});

describe('поля карточки по правилам показа: соответствие скрипту', () => {
    it('процент снят правилом — не пишется ни в новую, ни в существующую карточку (решение 18.11)', () => {
        const ruled = prepared(
            dtoOf({ scriptCompliance: 40, scriptIncluded: false }),
        );
        for (const mode of ['create', 'update'] as const) {
            expect(smartFieldsOf(ruled, mode)).not.toHaveProperty(
                'ufCrm128ScriptCompliance',
            );
        }
        const withScript = prepared(
            dtoOf({ scriptCompliance: 80, scriptIncluded: true }),
        );
        expect(
            smartFieldsOf(withScript, 'update').ufCrm128ScriptCompliance,
        ).toBe(80);
    });
});

describe('поля карточки по правилам показа: методика', () => {
    const withMethodology = (code: string, title: string) =>
        dtoOf({
            methodology: {
                code,
                version: '1.0.0',
                title,
                checkpoints: [],
                checkpointsDone: 0,
                checkpointsTotal: 0,
                spirals: null,
                spiralsFull: null,
                spiralsMinFull: null,
            },
        });

    it('имя методики для людей и версия (решение 18.11.2026)', () => {
        expect(
            smartFieldsOf(withMethodology('polyansky', 'Полянский'), 'update')
                .ufCrm128Methodology,
        ).toBe('Методика Полянского 1.0.0');
        expect(
            smartFieldsOf(withMethodology('voronezh', 'Воронеж'), 'update')
                .ufCrm128Methodology,
        ).toBe('Методика «Воронеж» 1.0.0');
    });

    it('без методики поле не пишется', () => {
        expect(smartFieldsOf(dtoOf(), 'update')).not.toHaveProperty(
            'ufCrm128Methodology',
        );
    });
});
