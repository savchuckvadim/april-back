import { CallReportSmartFieldSet } from './call-report-smart-field-set';
import { CallReportSectionInput } from './call-report-smart-writer.types';

/**
 * Запись полей разбора с тремя состояниями значения (смысл описан у
 * CallReportSmartItemInput): значение пишется; undefined — поле не
 * трогается; null — при обновлении существующей карточки поле снимается
 * (clear* накопителя полей), при создании новой не пишется.
 *
 * Решение «снимать или нет» принимается здесь одним флагом, форматы
 * сброса — в накопителе полей. Вынесено из сборки полей по лимиту файла.
 */
export class CallReportSmartNullableFields {
    constructor(
        private readonly set: CallReportSmartFieldSet,
        /** Обновление существующей карточки: null снимает поле. */
        private readonly resetNulls: boolean,
    ) {}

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
