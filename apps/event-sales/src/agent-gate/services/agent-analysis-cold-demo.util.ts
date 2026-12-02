import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_COLD_DEMO_UNREACHED_SECTIONS,
    isColdDemoRuleApplied,
    type CallReportSectionCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    AgentCallAnalysisDto,
    AgentSectionAnalysisDto,
} from '../dto/agent-analysis-request.dto';

/**
 * Правило портала «холодный звонок — цель показ» (cold_demo, 02.12.2026)
 * после модели: на холодном звонке и звонке под презентацию до согласия
 * клиента посмотреть систему потребности не выявляются, поэтому раздел
 * «Выявление потребностей» — неактуальный этап: актуальность 0, без оценки,
 * текстов, советов и цитаты. Модель может не послушаться блока в задании —
 * код страхует итог.
 *
 * Действует, когда в метке правил разбора есть правило, а ОКОНЧАТЕЛЬНЫЙ тип
 * звонка — из перечня правила. Согласился ли клиент на показ, код не знает:
 * раздел неактуален у этих типов всегда (умолчание 02.12.2026). Дальше всё
 * подстраивается само: бейджи «Потребности не выявлены» и «Слабое выявление
 * потребностей» при актуальности 0 — «неизвестно», взвешенная оценка
 * карточки считается без раздела, страница звонка раздел не показывает.
 */

const UNREACHED: ReadonlySet<string> = new Set(
    CALL_REPORT_COLD_DEMO_UNREACHED_SECTIONS,
);

/** Раздел уже такой, каким его делает правило: актуальность 0 и ничего больше. */
const isBare = (section: AgentSectionAnalysisDto): boolean =>
    section.relevance === 0 &&
    Object.entries(section).every(
        ([key, value]) =>
            key === 'section' ||
            key === 'relevance' ||
            value === undefined ||
            value === null,
    );

const unreachedOf = (
    section: CallReportSectionCode,
): AgentSectionAnalysisDto => ({ section, relevance: 0 });

/**
 * Страховка правила холодного звонка: разделы правила становятся
 * неактуальными; раздела нет в разборе с разделами — добавляется
 * неактуальным, чтобы бейджи и карточка читали «не применимо», а не «не
 * выявлено». Строка в журнал на каждый раздел. Правило не действует или
 * разделы уже такие — тот же объект.
 */
export function applyColdDemoRule(
    where: string,
    dto: AgentCallAnalysisDto,
    rulesTag: string,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (!dto.sections || !isColdDemoRuleApplied(rulesTag, dto.callType)) {
        return dto;
    }
    const present = new Set<string>(dto.sections.map(item => item.section));
    const missing = CALL_REPORT_COLD_DEMO_UNREACHED_SECTIONS.filter(
        code => !present.has(code),
    );
    const live = dto.sections.filter(
        item => UNREACHED.has(item.section) && !isBare(item),
    );
    if (live.length === 0 && missing.length === 0) return dto;
    const note = `тип «${dto.callType}», до согласия на показ потребности не выявляются (${where})`;
    for (const item of live) {
        logger.log(
            `Холодный звонок (правило портала): раздел ${item.section} ` +
                `(актуальность ${item.relevance}) стал неактуальным — ${note}`,
        );
    }
    for (const code of missing) {
        logger.log(
            `Холодный звонок (правило портала): раздел ${code} добавлен неактуальным — ${note}`,
        );
    }
    return {
        ...dto,
        sections: [
            ...dto.sections.map(item =>
                UNREACHED.has(item.section) ? unreachedOf(item.section) : item,
            ),
            ...missing.map(unreachedOf),
        ],
    };
}
