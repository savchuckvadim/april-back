import {
    parseFiveKAnalysisLines,
    parseHvostAnalysisLines,
    type ChecklistLine,
} from '../index';

/** Строки коротко: «вид/ключ/результат», ключа нет — «-». */
export const shapeOf = (lines: readonly ChecklistLine[]): string[] =>
    lines.map(line => `${line.kind}/${line.key ?? '-'}/${line.result}`);

/** Строки разбора «Хвоста» из строк текста — коротко. */
export const hvostShape = (...lines: string[]): string[] =>
    shapeOf(parseHvostAnalysisLines(lines.join('\n')));

/** Строки разбора 5К из строк текста — коротко. */
export const fiveKShape = (...lines: string[]): string[] =>
    shapeOf(parseFiveKAnalysisLines(lines.join('\n')));
