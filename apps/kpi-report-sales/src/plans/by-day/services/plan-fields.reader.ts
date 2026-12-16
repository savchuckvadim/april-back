/**
 * Значения планов в полях пользователя `UF_USR_A_SALES_PLAN_*`:
 *  - `readAll` — у ВСЕХ пользователей портала (`user.get` отдаёт и
 *    уволенных, кроме ботов и служебных) — для первого переноса: план
 *    уволенного тоже нужен, иначе его прошлые месяцы остались бы без плана.
 *    Постранично по 50 (`start` = `next` ответа; параметр строго в нижнем
 *    регистре — `START` user.get игнорирует). Страница без новых ID —
 *    СБОЙ (обход неполный, переносить по нему нельзя);
 *  - `readByIds` — у перечисленных (по 50 за вызов) вместе с признаком
 *    «активен»: зеркалу — сравнить с новыми значениями и не трогать
 *    уволенных.
 *
 * НЕ @Injectable: создаётся на вызов с инстансом bitrix из
 * `pbx.init(domain)` (CLAUDE.md: без this.bitrix в Injectable).
 */
import { BitrixService } from '@/modules/bitrix';
import {
    PLAN_INDICATORS,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import { parsePlanFieldValue } from '../../domain/plan-targets.service';
import type { PlanTargetValueDto } from '../../dto/plan-targets.dto';
import { PLAN_FIELDS_READ_CHUNK } from '../constants/plan-days.const';

const USER_ID_KEY = 'ID';
const USER_ACTIVE_KEY = 'ACTIVE';
/** Предел страниц обхода (50 × 400 = 20 000 пользователей). */
const MAX_PAGES = 400;

/** Поля планов сотрудника и признак «активен». */
export interface PlanFieldUser {
    userId: number;
    active: boolean;
    values: PlanTargetValueDto[];
}

interface UserPage {
    result?: Record<string, unknown>[];
    next?: number | string;
}

/** Обход пользователей не дочитан — переносить по нему нельзя. */
export class PlanFieldsReadError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PlanFieldsReadError';
    }
}

const ufNames = (): string[] =>
    PLAN_INDICATORS.map(indicator => planIndicatorUfName(indicator.code));

const isActive = (raw: unknown): boolean =>
    raw === true || raw === 'Y' || raw === 'true' || raw === 1;

function toFieldUser(row: Record<string, unknown>): PlanFieldUser {
    return {
        userId: Number(row[USER_ID_KEY]),
        active: isActive(row[USER_ACTIVE_KEY]),
        values: PLAN_INDICATORS.map(indicator => ({
            code: indicator.code,
            value: parsePlanFieldValue(
                row[planIndicatorUfName(indicator.code)],
            ),
        })),
    };
}

export class PlanFieldsReader {
    constructor(private readonly bitrix: BitrixService) {}

    /**
     * Все пользователи портала, у которых задан хотя бы один план.
     * `onPage` — после каждой страницы (продление замка переноса; не
     * продлился — исключение, обход прерывается).
     */
    async readAll(
        onPage: () => Promise<void> = () => Promise.resolve(),
    ): Promise<PlanFieldUser[]> {
        const seen = new Set<number>();
        const users: PlanFieldUser[] = [];
        let start: number | undefined;
        for (let page = 0; page < MAX_PAGES; page += 1) {
            const response = (await this.bitrix.api.call('user.get', {
                FILTER: {},
                SELECT: [USER_ID_KEY, USER_ACTIVE_KEY, ...ufNames()],
                SORT: USER_ID_KEY,
                ORDER: 'ASC',
                ...(start === undefined ? {} : { start }),
            })) as UserPage | undefined;
            const rows = Array.isArray(response?.result) ? response.result : [];
            const fresh = rows.filter(row => {
                const id = Number(row[USER_ID_KEY]);
                if (!Number.isInteger(id) || id <= 0 || seen.has(id)) {
                    return false;
                }
                seen.add(id);
                return true;
            });
            if (start !== undefined && fresh.length === 0) {
                throw new PlanFieldsReadError(
                    `user.get: страница start=${start} без новых пользователей — ` +
                        `обход остановлен на ${seen.size}, поля прочитаны не полностью`,
                );
            }
            users.push(
                ...fresh
                    .map(toFieldUser)
                    .filter(user =>
                        user.values.some(item => item.value !== null),
                    ),
            );
            await onPage();
            const next = Number(response?.next);
            if (!Number.isInteger(next) || next <= 0) return users;
            start = next;
        }
        throw new PlanFieldsReadError(
            `user.get: больше ${MAX_PAGES} страниц — поля прочитаны не полностью`,
        );
    }

    /** Перечисленные сотрудники (по 50 за вызов); не найденные — пропущены. */
    async readByIds(userIds: readonly number[]): Promise<PlanFieldUser[]> {
        const ids = [...new Set(userIds.filter(id => id > 0))];
        const users: PlanFieldUser[] = [];
        for (
            let index = 0;
            index < ids.length;
            index += PLAN_FIELDS_READ_CHUNK
        ) {
            const chunk = ids.slice(index, index + PLAN_FIELDS_READ_CHUNK);
            const response = (await this.bitrix.api.call('user.get', {
                FILTER: { [`=${USER_ID_KEY}`]: chunk.map(String) },
                SELECT: [USER_ID_KEY, USER_ACTIVE_KEY, ...ufNames()],
            })) as UserPage | undefined;
            const rows = Array.isArray(response?.result) ? response.result : [];
            users.push(...rows.map(toFieldUser));
        }
        return users;
    }
}
