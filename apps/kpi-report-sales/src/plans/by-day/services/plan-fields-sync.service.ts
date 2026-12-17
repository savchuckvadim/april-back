import {
    Injectable,
    Logger,
    ServiceUnavailableException,
} from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { PlansConfigService } from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_LEGACY_IMPORT_LOCK_TTL_MS,
    PLAN_LEGACY_IMPORT_POLL_MS,
    PLAN_LEGACY_IMPORT_WAIT_MS,
    planLegacyImportLockKey,
} from '../constants/plan-days.const';
import {
    legacyMigratedUsers,
    legacyNormDrafts,
    legacyOutOfRange,
} from '../domain/plan-legacy.util';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsReader, type PlanFieldUser } from './plan-fields.reader';
import { PlanJournalRepository } from './plan-journal.repository';
import { PlanLockService, type PlanLock } from './plan-lock.service';
import { PlanRosterService } from './plan-roster.service';
import {
    EMPTY_PLAN_SYNC_STATE,
    PlanStateRepository,
    type PlanSyncState,
} from './plan-state.repository';

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/** Итог ручки import-legacy. */
export interface PlanLegacyImportOutcome {
    state: PlanSyncState;
    /** Нормы уже были — ничего не переносилось. */
    alreadyImported: boolean;
}

/**
 * Первый перенос полей пользователя в нормы: при первом обращении к планам
 * после включения значения `UF_USR_A_SALES_PLAN_*` всех пользователей
 * становятся ЛИЧНЫМИ нормами «действует всегда» (`legacyNormDrafts`); по
 * показателю, где у всех активных сотрудников продаж одно и то же значение,
 * — одной нормой «для всех» (у кого вне ростера значение другое — личной).
 * Больше поля с нормами автоматически не сверяются: сохранения старым
 * окном планов идут через журнал (`PlanJournalService`).
 *
 * Отметка переноса — своя строка-сентинел (`PlanStateRepository`),
 * читается из базы при каждом обращении (одна строка; памяти в процессе
 * нет — сброс отметки в одном процессе не пропустит перенос в другом).
 * Один перенос за раз: замок в Redis продлевается на каждой странице
 * `user.get` (не продлился — перенос прерывается без отметки), второй
 * процесс ждёт до 30 секунд, затем 503. Значения вне integer-поля перенос
 * пропускает с warn. Без bitrix-состояния.
 */
@Injectable()
export class PlanFieldsSyncService {
    private readonly logger = new Logger(PlanFieldsSyncService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly locks: PlanLockService,
        private readonly config: PlansConfigService,
        private readonly repository: PlanDaysRepository,
        private readonly states: PlanStateRepository,
        private readonly cache: PlanDaysCacheService,
        private readonly journal: PlanJournalRepository,
        private readonly roster: PlanRosterService,
    ) {}

    /** Чтения и правки: первый перенос, если его не было; иначе — ничего. */
    async ensureSynced(domain: string, portalId: bigint): Promise<void> {
        const state = await this.states.readSync(portalId);
        if (state.importedAt) return;
        await this.runLocked(domain, portalId, null, false);
    }

    /**
     * Ручка import-legacy — только первый перенос: нормы у портала уже
     * есть — «уже перенесено», без изменений; нет — перенос полей (даже
     * если отметка переноса уже стоит: тогда поля были пустыми).
     */
    async importLegacy(
        domain: string,
        portalId: bigint,
        editorUserId: number,
    ): Promise<PlanLegacyImportOutcome> {
        if ((await this.repository.countNorms(portalId)) > 0) {
            return {
                state: await this.states.readSync(portalId),
                alreadyImported: true,
            };
        }
        const state = await this.runLocked(
            domain,
            portalId,
            editorUserId,
            true,
        );
        return { state, alreadyImported: false };
    }

    /**
     * Сохранение полей при выключенной настройке у портала без норм:
     * журнал не пишется — снять отметку переноса, чтобы следующее
     * включение перенесло поля заново («первый перенос всё покроет»), и
     * убрать ждущие строки журнала (их покроет тот же перенос). Портал,
     * который планы по дням не включал, отметки не имеет — только очистка
     * журнала (пустого).
     */
    async resetImportMark(domain: string, portalId: bigint): Promise<void> {
        const cleared = await this.journal.clear(portalId);
        if (cleared > 0) {
            this.logger.log(
                `${PLAN_DAYS_LOG_TAG} ${domain}: норм нет — строки журнала сохранений (${cleared}) убраны, их покроет первый перенос`,
            );
        }
        const state = await this.states.readSync(portalId);
        if (!state.importedAt) return;
        await this.states.writeSync(portalId, domain, {
            ...EMPTY_PLAN_SYNC_STATE,
        });
    }

    private async runLocked(
        domain: string,
        portalId: bigint,
        editorUserId: number | null,
        force: boolean,
    ): Promise<PlanSyncState> {
        const lock = await this.locks.acquire(
            planLegacyImportLockKey(domain),
            PLAN_LEGACY_IMPORT_LOCK_TTL_MS,
        );
        if (!lock) return this.waitForOther(domain, portalId);
        try {
            const current = await this.states.readSync(portalId);
            if (current.importedAt && !force) return current;
            const next = await this.importFields(
                domain,
                portalId,
                editorUserId,
                lock,
            );
            await this.states.writeSync(portalId, domain, next);
            await this.cache.invalidate(domain);
            return next;
        } finally {
            await this.locks.release(lock);
        }
    }

    /** Первый перенос; нормы уже есть (без отметки) — не дублировать. */
    private async importFields(
        domain: string,
        portalId: bigint,
        editorUserId: number | null,
        lock: PlanLock,
    ): Promise<PlanSyncState> {
        const now = new Date().toISOString();
        if ((await this.repository.countNorms(portalId)) > 0) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: нормы есть, отметки переноса нет — отметка восстановлена, поля не переносятся`,
            );
            return { importedAt: now, importNorms: 0, importUsers: 0 };
        }
        const config = await this.config.getConfig(domain);
        const { bitrix } = await this.pbx.init(domain);
        const users = await new PlanFieldsReader(bitrix).readAll(() =>
            this.locks.extendOrFail(lock, PLAN_LEGACY_IMPORT_LOCK_TTL_MS),
        );
        const drafts = legacyNormDrafts(
            users,
            config.indicators,
            editorUserId,
            await this.activeSalesRoster(domain, users),
        );
        const norms = await this.repository.createNorms(
            portalId,
            drafts,
            new Date(),
        );
        const migrated = legacyMigratedUsers(users);
        const outOfRange = legacyOutOfRange(users);
        if (outOfRange > 0) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: перенос пропустил значений полей вне integer-поля (больше 2³¹ − 1): ${outOfRange}`,
            );
        }
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${domain}: перенос полей пользователя в нормы — ` +
                `норм ${norms} (из них «для всех» ${drafts.filter(draft => draft.userId === null).length}), сотрудников ${migrated}`,
        );
        return { importedAt: now, importNorms: norms, importUsers: migrated };
    }

    /**
     * Ростер общей нормы переноса — активные сотрудники продаж: структура
     * отделов продаж (тот же ростер, что у зеркала: личных норм при первом
     * переносе ещё нет) без тех, кого user.get отдал неактивными.
     * Структура не прочиталась — пусто: переносятся только личные нормы.
     */
    private async activeSalesRoster(
        domain: string,
        users: readonly PlanFieldUser[],
    ): Promise<number[]> {
        const sales = await this.roster.salesUserIdsOrNull(domain);
        if (!sales) return [];
        const inactive = new Set(
            users.filter(user => !user.active).map(user => user.userId),
        );
        return sales.filter(userId => !inactive.has(userId));
    }

    /** Переносит другой процесс: ждать его, затем 503. */
    private async waitForOther(
        domain: string,
        portalId: bigint,
    ): Promise<PlanSyncState> {
        const deadline = Date.now() + PLAN_LEGACY_IMPORT_WAIT_MS;
        while (Date.now() < deadline) {
            await sleep(PLAN_LEGACY_IMPORT_POLL_MS);
            const state = await this.states.readSync(portalId);
            if (state.importedAt) return state;
        }
        throw new ServiceUnavailableException(
            'Идёт перенос планов из полей пользователя — повторите через минуту.',
        );
    }
}
