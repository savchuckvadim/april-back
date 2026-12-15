import {
    Injectable,
    Logger,
    ServiceUnavailableException,
} from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { PlansConfigService } from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_LEGACY_IMPORT_LOCK_PREFIX,
    PLAN_LEGACY_IMPORT_LOCK_TTL_MS,
    PLAN_LEGACY_IMPORT_POLL_MS,
    PLAN_LEGACY_IMPORT_WAIT_MS,
    PLAN_SYNC_MEMO_TTL_MS,
} from '../constants/plan-days.const';
import { legacyNormDrafts } from '../domain/plan-legacy.util';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanFieldsReader } from './plan-fields.reader';
import { PlanFieldsReconciler } from './plan-fields.reconciler';
import { PlanLockService, type PlanLock } from './plan-lock.service';
import {
    PlanStateRepository,
    type PlanSyncState,
} from './plan-state.repository';

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Поля пользователя ↔ нормы при включении планов по дням:
 *  - первое включение — разовый перенос значений полей в нормы
 *    «действует всегда» (`legacyNormDrafts`);
 *  - повторное включение — сверка: настройки kpi-sales портала сохраняли
 *    после прошлой сверки (могли выключить и включить) — поля, изменённые
 *    в обход норм, становятся личными нормами с начала текущего месяца
 *    (`PlanFieldsReconciler`). Ручка `import-legacy` сверяет принудительно.
 *
 * Состояние — своя строка-сентинел (`PlanStateRepository`, не конфиг
 * планов). Один перенос или сверка за раз: замок в Redis продлевается на
 * каждой странице `user.get`, второй процесс ждёт до 30 секунд, затем 503.
 * Сверенный портал процесс помнит 5 минут. Без bitrix-состояния.
 */
@Injectable()
export class PlanFieldsSyncService {
    private readonly logger = new Logger(PlanFieldsSyncService.name);
    private readonly synced = new Map<string, number>();

    constructor(
        private readonly pbx: PBXService,
        private readonly locks: PlanLockService,
        private readonly config: PlansConfigService,
        private readonly repository: PlanDaysRepository,
        private readonly states: PlanStateRepository,
        private readonly cache: PlanDaysCacheService,
        private readonly appSettings: PortalAppSettingsService,
        private readonly reconciler: PlanFieldsReconciler,
    ) {}

    /** Чтения и правки: перенос или сверка, если нужны; иначе — ничего. */
    async ensureSynced(domain: string, portalId: bigint): Promise<void> {
        if ((this.synced.get(domain) ?? 0) > Date.now()) return;
        const [state, settingsAt] = await Promise.all([
            this.states.readSync(portalId),
            this.settingsStamp(portalId),
        ]);
        if (!isSyncNeeded(state, settingsAt)) {
            this.remember(domain);
            return;
        }
        await this.runLocked(domain, portalId, null, false);
    }

    /** Ручка import-legacy: перенос (если не было) или принудительная сверка. */
    async forceSync(
        domain: string,
        portalId: bigint,
        editorUserId: number | null,
    ): Promise<PlanSyncState> {
        return this.runLocked(domain, portalId, editorUserId, true);
    }

    private async runLocked(
        domain: string,
        portalId: bigint,
        editorUserId: number | null,
        force: boolean,
    ): Promise<PlanSyncState> {
        const lock = await this.locks.acquire(
            `${PLAN_LEGACY_IMPORT_LOCK_PREFIX}:${domain}`,
            PLAN_LEGACY_IMPORT_LOCK_TTL_MS,
        );
        if (!lock) return this.waitForOther(domain, portalId);
        try {
            const state = await this.run(
                domain,
                portalId,
                editorUserId,
                force,
                lock,
            );
            this.remember(domain);
            return state;
        } finally {
            await this.locks.release(lock);
        }
    }

    private async run(
        domain: string,
        portalId: bigint,
        editorUserId: number | null,
        force: boolean,
        lock: PlanLock,
    ): Promise<PlanSyncState> {
        const [state, settingsAt] = await Promise.all([
            this.states.readSync(portalId),
            this.settingsStamp(portalId),
        ]);
        if (!force && !isSyncNeeded(state, settingsAt)) return state;
        const next = state.importedAt
            ? await this.reconciler.reconcile({
                  domain,
                  portalId,
                  state,
                  editorUserId,
                  force,
                  onPage: () => this.extend(lock),
              })
            : await this.importFields(domain, portalId, editorUserId, lock);
        const saved: PlanSyncState = {
            ...next,
            reconciledSettingsAt: settingsAt,
        };
        await this.states.writeSync(portalId, domain, saved);
        await this.cache.invalidate(domain);
        return saved;
    }

    /** Первый перенос; нормы уже есть (без состояния) — не дублировать. */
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
            return emptyImport(now);
        }
        const config = await this.config.getConfig(domain);
        const { bitrix } = await this.pbx.init(domain);
        const users = await new PlanFieldsReader(bitrix).readAll(() =>
            this.extend(lock),
        );
        const drafts = legacyNormDrafts(users, config.indicators, editorUserId);
        const norms = await this.repository.createNorms(
            portalId,
            drafts,
            new Date(),
        );
        const migrated = new Set(
            users
                .filter(user =>
                    user.values.some(
                        item => item.value !== null && item.value > 0,
                    ),
                )
                .map(user => user.userId),
        ).size;
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${domain}: перенос полей пользователя в нормы — ` +
                `норм ${norms}, сотрудников ${migrated}`,
        );
        return {
            importedAt: now,
            importNorms: norms,
            importUsers: migrated,
            reconciledAt: now,
            reconciledSettingsAt: null,
        };
    }

    private async extend(lock: PlanLock): Promise<void> {
        await this.locks.extend(lock, PLAN_LEGACY_IMPORT_LOCK_TTL_MS);
    }

    /** Момент сохранения настроек kpi-sales портала (ISO); нет строки — ''. */
    private async settingsStamp(portalId: bigint): Promise<string> {
        const records = await this.appSettings.listByPortal(Number(portalId));
        const record = records.find(
            item => item.appCode === EnumPortalAppCode.kpiSales,
        );
        return record?.updatedAt?.toISOString() ?? '';
    }

    private remember(domain: string): void {
        this.synced.set(domain, Date.now() + PLAN_SYNC_MEMO_TTL_MS);
    }

    /** Переносит или сверяет другой процесс: ждать его, затем 503. */
    private async waitForOther(
        domain: string,
        portalId: bigint,
    ): Promise<PlanSyncState> {
        const deadline = Date.now() + PLAN_LEGACY_IMPORT_WAIT_MS;
        while (Date.now() < deadline) {
            await sleep(PLAN_LEGACY_IMPORT_POLL_MS);
            const [state, settingsAt] = await Promise.all([
                this.states.readSync(portalId),
                this.settingsStamp(portalId),
            ]);
            if (!isSyncNeeded(state, settingsAt)) {
                this.remember(domain);
                return state;
            }
        }
        throw new ServiceUnavailableException(
            'Идёт перенос или сверка планов из полей пользователя — повторите через минуту.',
        );
    }
}

/** Перенос не делался или настройки сохраняли после прошлой сверки. */
export function isSyncNeeded(
    state: PlanSyncState,
    settingsAt: string,
): boolean {
    return !state.importedAt || state.reconciledSettingsAt !== settingsAt;
}

const emptyImport = (now: string): PlanSyncState => ({
    importedAt: now,
    importNorms: 0,
    importUsers: 0,
    reconciledAt: now,
    reconciledSettingsAt: null,
});
