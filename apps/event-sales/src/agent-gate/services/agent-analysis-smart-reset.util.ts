import { CallReportSectionInput } from '@lib/call-lib/call-report/services/call-report-smart-writer.service';
import {
    AgentCallAnalysisDto,
    AgentSectionAnalysisDto,
} from '../dto/agent-analysis-request.dto';

/**
 * Показатели разбора, которые правила делают «не оценено», — во вход
 * писателя карточки как null («снять»), а не как отсутствие поля: при
 * переразборе в существующую карточку иначе оставалось значение прошлого
 * разбора (смысл null — у CallReportSmartItemInput). Чистые функции.
 */

/**
 * Признак «потребности выявлены» для карточки: «не оценивалось» по правилу
 * холодного звонка (метка `needsNotAssessed`, само поле правило убирает) —
 * null; иначе как в разборе.
 */
export function smartNeedsFoundOf(
    dto: Pick<AgentCallAnalysisDto, 'needsFound' | 'needsNotAssessed'>,
): boolean | null | undefined {
    return dto.needsNotAssessed === true ? null : dto.needsFound;
}

/**
 * Разделы для карточки. У неактуального раздела (актуальность — число не
 * больше 0: правила портала «холодный звонок» и «обрыв связи» или сама
 * модель — разговор до этапа не дошёл) оценки, разбора и советов нет: чего
 * нет — null, при обновлении карточки поле снимается. У актуального
 * раздела и раздела без числовой актуальности (null из сохранённой записи)
 * пропуск по-прежнему «не трогать».
 */
export function smartSectionsOf(
    sections: readonly AgentSectionAnalysisDto[] | undefined,
): CallReportSectionInput[] | undefined {
    return sections?.map(item => {
        const unreached =
            typeof item.relevance === 'number' && item.relevance <= 0;
        const absent = unreached ? null : undefined;
        return {
            section: item.section,
            relevance: item.relevance,
            score: item.score ?? absent,
            analysis: item.analysis ?? absent,
            advice: item.advice ?? absent,
        };
    });
}
