/**
 * Сборка частей дня дайджеста под замками «уже считается» (замки —
 * `DigestBuildLockService`). Часть — то, что лежит в кэше своим ключом и не
 * зависит от выборки сотрудников: партиция дня (события, план, звонки,
 * презентации), задачи дня одного сотрудника, снимок «просрочено» по своему
 * составу. Ключ кэша части — он же имя её замка: второй расчёт ждёт ровно те
 * части, что собирает сосед, остальные собирает сам. Без Битрикса: чтение и
 * сборка — замыкания вызывающего.
 */
import type { Logger } from '@nestjs/common';
import {
    KPI_DIGEST_BUILD_WAIT,
    type DigestBuildWait,
} from '../constants/digest-build-lock.const';
import type {
    DigestBuildLock,
    DigestBuildLockPort,
} from '../services/digest-build-lock.service';

/** Части одной сборки: ключи (день, сотрудник…), чтение кэша и сборка. */
export interface DigestParts<K, T> {
    keys: readonly K[];
    /** Имя части — ключ её кэша (им же называется замок). */
    nameOf: (key: K) => string;
    /** Готовые части из кэша (промах — нет в карте). */
    read: (keys: readonly K[]) => Promise<Map<K, T>>;
    /** Собрать части и записать в кэш (write-through). */
    build: (keys: readonly K[]) => Promise<Map<K, T>>;
    /** «Пересчитать»: соседей не ждать и кэш не читать — собрать заново. */
    force: boolean;
}

/** Исполнитель частей дня: с замками либо сразу (`runDigestDirectly`). */
export type DigestExclusive = <K, T>(
    parts: DigestParts<K, T>,
) => Promise<Map<K, T>>;

/** Без замков (тесты, ручка списка задач): сборка сразу. */
export const runDigestDirectly: DigestExclusive = parts =>
    parts.build(parts.keys);

type DigestExclusiveLogger = Pick<Logger, 'log' | 'warn'>;

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Подпись частей в журнале: первая и сколько всего. */
const labelOf = <K>(nameOf: (key: K) => string, keys: readonly K[]) =>
    keys.length > 1 ? `${nameOf(keys[0])}… (${keys.length})` : nameOf(keys[0]);

/** Взятые части: из кэша (собрал сосед) и собранные сами. */
interface DigestPartsTaken<K, T> {
    values: Map<K, T>;
    /** Сколько частей пришлось собрать самим (в кэше их не было). */
    built: number;
}

/** Части из кэша, недостающие — сборкой (forceRefresh — только сборка). */
async function readOrBuild<K, T>(
    parts: DigestParts<K, T>,
    keys: readonly K[],
): Promise<DigestPartsTaken<K, T>> {
    if (parts.force) {
        return { values: await parts.build(keys), built: keys.length };
    }
    const ready = await parts.read(keys);
    const rest = keys.filter(key => !ready.has(key));
    if (!rest.length) return { values: ready, built: 0 };
    const built = await parts.build(rest);
    return { values: new Map([...ready, ...built]), built: rest.length };
}

/**
 * Собрать части под замками. Заход: взять свободные замки частей (без
 * ожидания) и под ними прочитать кэш (сосед мог дописать) и собрать
 * недостающие; замки снимаются и при сбое — сосед не ждёт до TTL. Части под
 * замком соседа — опрос раз в `pollMs`, пока его замок жив (сосед работает
 * — замок продлевается; умер — истекает за TTL): освободились — следующий
 * заход (кэш уже с частями соседа; их нет — сосед упал, собираем сами).
 * Ожидание считается от его начала, своя сборка в него не входит; дольше
 * потолка `waitMs` — оставшиеся собираются без замка (сосед жив, но
 * завис). «Пересчитать» (`force`) соседей не ждёт: свободные замки берёт
 * (пусть другие ждут его), собирает всё сразу. Замки недоступны (Redis) —
 * без замка: замок только экономит запросы к Битриксу и не должен ронять
 * дайджест.
 */
export async function runDigestParts<K, T>(
    locks: DigestBuildLockPort,
    domain: string,
    parts: DigestParts<K, T>,
    logger: DigestExclusiveLogger,
    wait: DigestBuildWait = KPI_DIGEST_BUILD_WAIT,
): Promise<Map<K, T>> {
    const result = new Map<K, T>();
    const take = (map: Map<K, T>) =>
        map.forEach((value, key) => result.set(key, value));
    const label = (keys: readonly K[]) => labelOf(parts.nameOf, keys);
    let pending = [...parts.keys];
    /** Начало текущего ожидания соседа; null — не ждём. */
    let waitingSince: number | null = null;
    let waitedMs = 0;
    const stopWaiting = () => {
        if (waitingSince !== null) waitedMs += Date.now() - waitingSince;
        waitingSince = null;
    };
    while (pending.length) {
        let lock: DigestBuildLock;
        try {
            lock = await locks.acquire(domain, pending.map(parts.nameOf));
        } catch (error) {
            logger.warn(
                `[${domain}] замки частей ${label(pending)} недоступны — собираем без замка: ${messageOf(error)}`,
            );
            take(await parts.build(pending));
            break;
        }
        const own = new Set(lock.names);
        const mine = parts.force
            ? pending
            : pending.filter(key => own.has(parts.nameOf(key)));
        try {
            if (mine.length) {
                const waited = waitingSince !== null;
                stopWaiting();
                const taken = await readOrBuild(parts, mine);
                if (waited && taken.built) {
                    logger.warn(
                        `[${domain}] части ${label(mine)}: замок снят, частей в кэше нет: ${taken.built} (сосед упал, остановлен пересчётом или его замок истёк) — собрали сами`,
                    );
                }
                take(taken.values);
            }
        } finally {
            await locks.release(lock);
        }
        const done = new Set(mine);
        pending = pending.filter(key => !done.has(key));
        if (!pending.length) break;
        waitingSince ??= Date.now();
        if (Date.now() + wait.pollMs > waitingSince + wait.waitMs) {
            stopWaiting();
            logger.warn(
                `[${domain}] части ${label(pending)}: замок соседа жив дольше потолка ${wait.waitMs} мс (сосед завис?) — собираем сами без замка`,
            );
            take(await parts.build(pending));
            break;
        }
        await sleep(wait.pollMs);
    }
    if (waitedMs > 0) {
        logger.log(
            `[${domain}] части ${label(parts.keys)}: ждали соседа ${waitedMs} мс`,
        );
    }
    return result;
}

/** Исполнитель частей портала: замков нет — сборка сразу. */
export function digestExclusiveOf(
    locks: DigestBuildLockPort | undefined,
    domain: string,
    logger: DigestExclusiveLogger,
    wait: DigestBuildWait = KPI_DIGEST_BUILD_WAIT,
): DigestExclusive {
    if (!locks) return runDigestDirectly;
    return parts => runDigestParts(locks, domain, parts, logger, wait);
}

/**
 * Одна часть (партиция дня, снимок) через исполнитель: `read` — из кэша
 * (null — нет), `build` — собрать и записать.
 */
export async function runDigestPart<T>(
    exclusive: DigestExclusive,
    name: string,
    force: boolean,
    read: () => Promise<T | null>,
    build: () => Promise<T>,
): Promise<T> {
    const parts = await exclusive<string, T>({
        keys: [name],
        nameOf: key => key,
        force,
        read: async () => {
            const ready = new Map<string, T>();
            const value = await read();
            if (value !== null) ready.set(name, value);
            return ready;
        },
        build: async () => new Map([[name, await build()]]),
    });
    const value = parts.get(name);
    if (value === undefined) {
        throw new Error(`Часть дайджеста ${name} не собрана`);
    }
    return value;
}
