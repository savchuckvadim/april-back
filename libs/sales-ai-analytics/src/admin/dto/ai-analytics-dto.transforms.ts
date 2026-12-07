/**
 * Общие преобразования полей DTO админки AI-аналитики (`@Transform`).
 */
import { normalizeTranscriptionId } from '../../contracts/reanalysis-list.types';

/** Строка без пробелов по краям и в нижнем регистре (домен портала); не строка — как есть. */
export const trimLower = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Один номер транскрипции без ведущих нулей; не строка — как есть. */
export const normalizeTranscriptionIdValue = ({
    value,
}: {
    value: unknown;
}): unknown =>
    typeof value === 'string' ? normalizeTranscriptionId(value) : value;

/**
 * Номера транскрипций без ведущих нулей (`0071869` → `71869`): иначе один
 * звонок прошёл бы проверку повторов дважды. Не массив или не строки — как
 * есть (их отсекают валидаторы).
 */
export const normalizeTranscriptionIds = ({
    value,
}: {
    value: unknown;
}): unknown =>
    Array.isArray(value)
        ? value.map((item: unknown) =>
              normalizeTranscriptionIdValue({ value: item }),
          )
        : value;
