import {
    CHECKPOINT_KIND_DEFAULT,
    CHECKPOINT_KINDS,
    checkpointKindOf,
    type CheckpointKind,
    type Methodology,
} from './methodology.types';

/**
 * Вид пункта у существующего кода не меняется (правка ревью 02.12.2026):
 * разборы хранят статус пункта по коду, а список разборов читает вид из
 * текущего конфига — пункт, ставший ошибкой, прочитал бы старое «выполнен»
 * как «ошибка была». Сменить смысл пункта — завести новый код. Чистые
 * функции.
 */

const KIND_TITLES: Readonly<Record<CheckpointKind, string>> = {
    check: 'проверка',
    error: 'ошибка',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Код пункта → вид из сохранённого конфига (сырой JSON: даже не проходящий
 * нынешнюю проверку конфиг помнит, какими были пункты).
 */
export function storedCheckpointKinds(
    config: unknown,
): ReadonlyMap<string, CheckpointKind> {
    const kinds = new Map<string, CheckpointKind>();
    if (!isRecord(config) || !Array.isArray(config.checkpoints)) return kinds;
    for (const item of config.checkpoints) {
        if (!isRecord(item) || typeof item.code !== 'string') continue;
        const kind = (CHECKPOINT_KINDS as readonly unknown[]).includes(
            item.kind,
        )
            ? (item.kind as CheckpointKind)
            : CHECKPOINT_KIND_DEFAULT;
        if (!kinds.has(item.code)) kinds.set(item.code, kind);
    }
    return kinds;
}

/** Ошибки на русском: пункты, у которых сменился вид при том же коде. */
export function checkpointKindChanges(
    stored: unknown,
    next: Pick<Methodology, 'checkpoints'>,
): string[] {
    const before = storedCheckpointKinds(stored);
    return next.checkpoints.flatMap((checkpoint, index) => {
        const was = before.get(checkpoint.code);
        const now = checkpointKindOf(checkpoint);
        if (was === undefined || was === now) return [];
        return [
            `checkpoints[${index}].kind: у пункта «${checkpoint.code}» нельзя ` +
                `менять вид (было «${KIND_TITLES[was]}», стало «${KIND_TITLES[now]}») — ` +
                'прежние разборы хранят статус по коду и прочитались бы ' +
                'наоборот. Заведите пункт с новым кодом.',
        ];
    });
}
