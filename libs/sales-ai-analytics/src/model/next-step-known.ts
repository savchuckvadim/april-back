import {
    isConnectionLostReported,
    type CallReportConnectionLostSource,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-connection-lost.util';
import { nonEmptyText } from './sections.util';

/**
 * Следующий шаг в сводных показателях при обрыве связи. Разговор, в разборе
 * которого отмечен обрыв связи (исход «Связь прервалась» или такой сбой в
 * списке сбоев), мог не дойти до договорённости: если шаг в нём не назначен
 * или назначен без даты, судить о дисциплине следующего шага по нему нельзя
 * — для показателей шага он «неизвестен» и не входит ни в числитель, ни в
 * знаменатель. Шаг с датой в таком разговоре считается как обычно.
 *
 * Признак обрыва — тот же, что у бейджей «Следующий контакт не назначен» и
 * «Следующий контакт без даты» (`isConnectionLostReported`): доля в сводке
 * и число звонков с бейджем считаются по одному правилу. Один источник
 * правила для всех читателей
 * (доля «шаг с датой», «шаг без даты», пульс, матрица, итоги периода,
 * повестка, отчёт собственнику, потолки оценок).
 *
 * Чистые функции без DI, Bitrix и Prisma.
 */

/** Следующий шаг из разбора: назначен ли и на какую дату. */
export interface NextStepFacts {
    set: boolean;
    date: string | null;
}

/** Что правилу нужно от строки звонка: шаг из разбора и факты об обрыве. */
export interface NextStepSignalRow {
    nextStep?: NextStepFacts | null;
    /** Факты отчёта разбора; из них читаются исход разговора и сбои. */
    report?: CallReportConnectionLostSource | null;
}

/** Шаг назначен и у него есть дата (непустой текст). */
export const isNextStepDated = (
    step: NextStepFacts | null | undefined,
): boolean => step?.set === true && nonEmptyText(step.date) !== null;

/**
 * Правило по готовым признакам: «в разборе отмечен обрыв связи» и «шаг
 * назначен с датой». Нужно читателям, у которых строка уже свёрнута в
 * признаки (отчёт собственнику хранит «с датой», исход и коды сбоев).
 */
export const isNextStepUnknownBy = (
    connectionLost: boolean,
    stepDated: boolean,
): boolean => connectionLost && !stepDated;

/**
 * Следующий шаг звонка для показателей неизвестен: в разборе отмечен обрыв
 * связи, а шаг не назначен, назначен без даты или не прочитан из разбора.
 */
export const isNextStepUnknown = (row: NextStepSignalRow): boolean =>
    isNextStepUnknownBy(
        isConnectionLostReported(row.report),
        isNextStepDated(row.nextStep),
    );

/** Строки, по которым судят о следующем шаге: без «неизвестных». */
export const withKnownNextStep = <T extends NextStepSignalRow>(
    rows: readonly T[],
): T[] => rows.filter(row => !isNextStepUnknown(row));
