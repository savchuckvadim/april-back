import {
    METHODOLOGY_APPLICABILITY_LISTS,
    type MethodologyApplicability,
} from './methodology-stability.types';
import {
    checkpointKindOf,
    type MethodologyCheckpoint,
} from './methodology.types';
import { isRecord, text } from './methodology-validator.util';

/**
 * Ссылки полей устойчивости пункта на другие пункты (04.12.2026): кого
 * исключает `excludedBy` и от кого зависит `applicable`. Вынесено из
 * methodology-stability.validator по лимиту файла; проверяется, когда
 * разобраны все пункты. Ошибки копятся все сразу, по-русски, с путём до
 * поля.
 */

type Configs = ReadonlyMap<string, MethodologyCheckpoint>;

/** Пункт применим к типу звонка. */
const appliesTo = (checkpoint: MethodologyCheckpoint, type: string): boolean =>
    (checkpoint.types as readonly string[]).includes(type);

/**
 * Поле только у пункта-проверки, которую оценивает модель: у ошибки «нет
 * ошибки» и «неприменимо» равнозначны, правило считает код.
 */
function ownerAllowed(
    checkpoint: MethodologyCheckpoint,
    path: string,
    errors: string[],
): boolean {
    if (checkpointKindOf(checkpoint) === 'error') {
        errors.push(
            `${path}: у пункта-ошибки поля нет — оно только у пункта-проверки, который оценивает модель`,
        );
        return false;
    }
    if (checkpoint.rule !== undefined) {
        errors.push(
            `${path}: у пункта-правила поля нет — его статус считает код, а не модель`,
        );
        return false;
    }
    return true;
}

/** Пункт-ссылка: существует, не сам пункт, оценивается моделью; иначе — ошибка и undefined. */
function referenceOf(
    code: string,
    at: string,
    owner: MethodologyCheckpoint,
    configs: Configs,
    errors: string[],
): MethodologyCheckpoint | undefined {
    const target = configs.get(code);
    if (code === owner.code) {
        errors.push(`${at}: «${code}» — сам пункт, ссылаться на себя нельзя`);
    } else if (target === undefined) {
        errors.push(`${at}: пункт «${code}» не найден среди пунктов методики`);
    } else if (target.rule !== undefined) {
        errors.push(
            `${at}: «${code}» — пункт-правило; нужен пункт, который оценивает модель`,
        );
    } else {
        return target;
    }
    return undefined;
}

/**
 * Ошибки `excludedBy`: каждая — пункт-ошибка, которую оценивает модель, и
 * относится хотя бы к одному типу звонка самого пункта.
 */
function validateExcludedBy(
    checkpoint: MethodologyCheckpoint,
    codes: readonly string[],
    path: string,
    configs: Configs,
    errors: string[],
): void {
    codes.forEach((code, index) => {
        const at = `${path}[${index}]`;
        const error = referenceOf(code, at, checkpoint, configs, errors);
        if (error === undefined) return;
        if (checkpointKindOf(error) !== 'error') {
            errors.push(
                `${at}: «${code}» — не пункт-ошибка; исключает только ошибка (kind: error)`,
            );
        } else if (!checkpoint.types.some(type => appliesTo(error, type))) {
            errors.push(
                `${at}: ошибка «${code}» не относится ни к одному типу звонка пункта`,
            );
        }
    });
}

/**
 * Пункты условий: каждый оценивает модель и относится ко ВСЕМ типам звонка
 * самого пункта — чтобы он всегда был в итоге.
 */
function validateApplicable(
    checkpoint: MethodologyCheckpoint,
    applicability: MethodologyApplicability,
    path: string,
    configs: Configs,
    errors: string[],
): void {
    for (const list of METHODOLOGY_APPLICABILITY_LISTS) {
        (applicability[list] ?? []).forEach((code, index) => {
            const at = `${path}.${list}[${index}]`;
            const target = referenceOf(code, at, checkpoint, configs, errors);
            if (target === undefined) return;
            for (const type of checkpoint.types) {
                if (appliesTo(target, type)) continue;
                errors.push(
                    `${at}: пункт «${code}» не относится к типу «${type}» — пункт условия должен относиться ко всем типам звонка пункта`,
                );
            }
        });
    }
}

/**
 * Позиция пункта в исходном списке конфига — для пути в тексте ошибки:
 * негодные элементы при разборе пропускаются, и позиции могут разойтись.
 */
function inputIndexOf(input: unknown, code: string, fallback: number): number {
    const index = Array.isArray(input)
        ? input.findIndex(
              (item: unknown) => isRecord(item) && text(item.code) === code,
          )
        : -1;
    return index >= 0 ? index : fallback;
}

/**
 * Ссылки полей устойчивости на другие пункты — когда разобраны все пункты.
 * `input` — исходный список пунктов конфига (для путей в ошибках).
 */
export function validateCheckpointStability(
    checkpoints: readonly MethodologyCheckpoint[],
    input: unknown,
    errors: string[],
): void {
    const configs: Configs = new Map(
        checkpoints.map(checkpoint => [checkpoint.code, checkpoint]),
    );
    checkpoints.forEach((checkpoint, position) => {
        const index = inputIndexOf(input, checkpoint.code, position);
        const path = `checkpoints[${index}]`;
        const { excludedBy, applicable } = checkpoint;
        if (
            excludedBy !== undefined &&
            ownerAllowed(checkpoint, `${path}.excludedBy`, errors)
        ) {
            validateExcludedBy(
                checkpoint,
                excludedBy,
                `${path}.excludedBy`,
                configs,
                errors,
            );
        }
        if (
            applicable !== undefined &&
            ownerAllowed(checkpoint, `${path}.applicable`, errors)
        ) {
            validateApplicable(
                checkpoint,
                applicable,
                `${path}.applicable`,
                configs,
                errors,
            );
        }
    });
}
