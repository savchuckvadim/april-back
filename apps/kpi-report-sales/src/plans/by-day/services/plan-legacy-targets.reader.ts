/**
 * Значения планов из полей пользователя `UF_USR_A_SALES_PLAN_*` у ВСЕХ
 * пользователей портала (`user.get` отдаёт и уволенных, кроме ботов и
 * служебных) — для разового переноса в нормы: план уволенного тоже
 * нужен, иначе его прошлые месяцы остались бы без плана.
 *
 * Постранично по 50 (`start` = `next` ответа; параметр строго в нижнем
 * регистре — `START` user.get игнорирует). Страница без новых ID
 * останавливает обход и пишет предупреждение — защита от зацикливания.
 *
 * НЕ @Injectable: создаётся на вызов с инстансом bitrix из
 * `pbx.init(domain)` (CLAUDE.md: без this.bitrix в Injectable).
 */
import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import {
    PLAN_INDICATORS,
    planIndicatorUfName,
} from '../../constants/plan-indicators.const';
import { parsePlanFieldValue } from '../../domain/plan-targets.service';
import type { PlanUserTargetsDto } from '../../dto/plan-targets.dto';

const USER_ID_KEY = 'ID';
/** Предел страниц обхода (50 × 400 = 20 000 пользователей). */
const MAX_PAGES = 400;

interface UserPage {
    result?: Record<string, unknown>[];
    next?: number | string;
}

export class PlanLegacyTargetsReader {
    private readonly logger = new Logger(PlanLegacyTargetsReader.name);

    constructor(private readonly bitrix: BitrixService) {}

    /** Сотрудники, у которых задан хотя бы один план (значение > 0 или нет). */
    async readAll(): Promise<PlanUserTargetsDto[]> {
        const ufNames = PLAN_INDICATORS.map(indicator =>
            planIndicatorUfName(indicator.code),
        );
        const seen = new Set<number>();
        const targets: PlanUserTargetsDto[] = [];
        let start: number | undefined;
        for (let page = 0; page < MAX_PAGES; page += 1) {
            const response = (await this.bitrix.api.call('user.get', {
                FILTER: {},
                SELECT: [USER_ID_KEY, ...ufNames],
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
                this.logger.warn(
                    `user.get: страница start=${start} без новых строк — обход остановлен на ${seen.size}`,
                );
                break;
            }
            targets.push(...fresh.flatMap(row => this.toTargets(row)));
            const next = Number(response?.next);
            if (!Number.isInteger(next) || next <= 0) return targets;
            start = next;
        }
        return targets;
    }

    /** Строка пользователя → планы; ни одного значения — пусто. */
    private toTargets(row: Record<string, unknown>): PlanUserTargetsDto[] {
        const values = PLAN_INDICATORS.map(indicator => ({
            code: indicator.code,
            value: parsePlanFieldValue(
                row[planIndicatorUfName(indicator.code)],
            ),
        }));
        if (values.every(item => item.value === null)) return [];
        return [{ userId: Number(row[USER_ID_KEY]), values }];
    }
}
