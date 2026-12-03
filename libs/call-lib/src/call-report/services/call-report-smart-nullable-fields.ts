import { CallReportSmartFieldSet } from './call-report-smart-field-set';
import { CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT } from './call-report-smart-writer.const';
import {
    CallReportSectionInput,
    CallReportSmartWriteMode,
} from './call-report-smart-writer.types';

/**
 * Запись полей разбора с тремя состояниями значения (смысл описан у
 * CallReportSmartItemInput): значение пишется; undefined — поле не
 * трогается; null — при обновлении существующей карточки поле снимается
 * (clear* накопителя полей), при создании новой не пишется.
 *
 * Решение «снимать или нет» принимается здесь по режиму записи, форматы
 * сброса — в накопителе полей. Вынесено из сборки полей по лимиту файла.
 */
export class CallReportSmartNullableFields {
    /** Обновление существующей карточки: null снимает поле. */
    private readonly resetNulls: boolean;

    constructor(
        private readonly set: CallReportSmartFieldSet,
        mode: CallReportSmartWriteMode,
    ) {
        this.resetNulls = mode === 'update';
    }

    bool(code: string, value: boolean | null | undefined): void {
        if (value !== null) {
            this.set.setBool(code, value);
            return;
        }
        if (this.resetNulls) this.set.clearBool(code);
    }

    /** Короткий текст (ужимается до <700 байт, см. setShortText). */
    shortText(code: string, value: string | null | undefined): void {
        if (value !== null) {
            this.set.setShortText(code, value);
            return;
        }
        if (this.resetNulls) this.set.clearText(code);
    }

    text(code: string, value: string | null | undefined): void {
        if (value !== null) {
            this.set.set(code, value);
            return;
        }
        if (this.resetNulls) this.set.clearText(code);
    }

    number(code: string, value: number | null | undefined): void {
        if (value !== null) {
            this.set.set(code, value);
            return;
        }
        if (this.resetNulls) this.set.clearNumber(code);
    }

    /**
     * Пункты чек-листа boolean-полями: объекта нет — ни один пункт не
     * трогается; объект null — снимаются все пункты; пункт null — этот
     * пункт; пункта в объекте нет — он не трогается.
     */
    checklist<K extends string>(
        codes: Readonly<Record<K, string>>,
        items: Partial<Record<K, boolean | null>> | null | undefined,
    ): void {
        if (items === undefined) return;
        for (const key of Object.keys(codes) as K[]) {
            this.bool(codes[key], items === null ? null : items[key]);
        }
    }

    /** Поля раздела разбора: актуальность, оценка, разбор, советы. */
    section(section: CallReportSectionInput): void {
        const code = section.section;
        this.set.set(`${code}_RELEVANCE`, section.relevance);
        this.number(`${code}_SCORE`, section.score);
        this.text(`${code}_ANALYSIS`, section.analysis);
        this.text(`${code}_ADVICE`, section.advice);
    }
}

/**
 * Текст поля разбора чек-листа (решение владельца 03.12.2026): текст
 * модели пишется как есть; чек-лист не оценивался (итог null и ни одного
 * ответа по пунктам) и текста нет — «Не оценивался», одинаково для новой и
 * переразобранной карточки; иначе — как во входе (null снять, undefined не
 * трогать). Итог undefined (поля во входе нет) текст не подставляет.
 */
export function checklistAnalysisText(
    done: boolean | null | undefined,
    items: object | null | undefined,
    analysis: string | null | undefined,
): string | null | undefined {
    if (typeof analysis === 'string' && analysis.trim() !== '') return analysis;
    const answered =
        items !== null &&
        items !== undefined &&
        Object.values(items).some(value => typeof value === 'boolean');
    if (done === null && !answered) {
        return CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT;
    }
    return analysis;
}
