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
 * Правило портала «холодный звонок — цель показ» (cold_demo) после модели:
 * на холодном звонке и звонке под презентацию потребности не оцениваются
 * (решение владельца 03.12.2026, простая версия правила). Модель может не
 * послушаться блока в задании — код страхует итог:
 * - раздел «Выявление потребностей» — актуальность 0, без оценки, текстов,
 *   советов и цитаты (нет раздела — добавляется неактуальным);
 * - признак «потребности выявлены» (`needsFound`) убирается: «не
 *   оценивалось», а не «нет». Отсутствие поля уже означает «неизвестно» у
 *   всех читателей: поле карточки NEEDS_FOUND в новую карточку не пишется,
 *   в существующей снимается (по признаку ниже — как у новой), факт
 *   страницы звонка не показывается, доли отчёта собственнику и сигналы
 *   его не считают;
 * - ставится явный признак `needsNotAssessed: true` — там, где читатель
 *   считает «нет поля» как «нет» (доля «показ под потребности» отчёта
 *   собственнику, как на проде), «не оценивалось» отличается только по нему.
 *   У разбора без правила признака нет — форма записи прежняя.
 *
 * Применяется к разбору целиком или никак: блок правила был в задании
 * (метка правил разбора несёт правило) И окончательный тип звонка — из
 * перечня. Тип ушёл из перечня после синтеза или блока в задании не было —
 * разбор как прислала модель (строку в журнал пишет конвейер, где тип
 * уточняется). Дальше подстраивается само: бейджи «Потребности не выявлены»
 * и «Слабое выявление потребностей» — «неизвестно», взвешенная оценка
 * карточки без раздела, страница звонка раздел не показывает.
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

/** Признак потребностей ещё стоит («да» или «нет»), а не «не оценивалось». */
const needsAssessed = (dto: AgentCallAnalysisDto): boolean =>
    typeof dto.needsFound === 'boolean';

/**
 * Страховка правила холодного звонка: разделы правила неактуальны, признак
 * потребностей — «не оценивалось». Строка в журнал на каждое изменение.
 * Правило не применяется или разбор уже такой — тот же объект.
 */
export function applyColdDemoRule(
    where: string,
    dto: AgentCallAnalysisDto,
    rulesTag: string,
    logger: Pick<Logger, 'log'>,
): AgentCallAnalysisDto {
    if (!isColdDemoRuleApplied(rulesTag, dto.callType)) return dto;
    const sections = dto.sections;
    const present = new Set<string>((sections ?? []).map(item => item.section));
    const missing = sections
        ? CALL_REPORT_COLD_DEMO_UNREACHED_SECTIONS.filter(
              code => !present.has(code),
          )
        : [];
    const live = (sections ?? []).filter(
        item => UNREACHED.has(item.section) && !isBare(item),
    );
    const assessed = needsAssessed(dto);
    if (
        live.length === 0 &&
        missing.length === 0 &&
        !assessed &&
        dto.needsNotAssessed === true
    ) {
        return dto;
    }
    const note = `тип «${dto.callType}», потребности в таком звонке не оцениваются (${where})`;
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
    if (assessed) {
        logger.log(
            `Холодный звонок (правило портала): признак «потребности выявлены» ` +
                `(${dto.needsFound ? 'да' : 'нет'}) → «не оценивалось» — ${note}`,
        );
    }
    return {
        ...dto,
        ...(sections
            ? {
                  sections: [
                      ...sections.map(item =>
                          UNREACHED.has(item.section)
                              ? unreachedOf(item.section)
                              : item,
                      ),
                      ...missing.map(unreachedOf),
                  ],
              }
            : {}),
        needsFound: undefined,
        needsNotAssessed: true,
    };
}
