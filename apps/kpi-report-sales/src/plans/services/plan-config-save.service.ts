import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { ReportViewSettingsReader } from '../../report';
import type { PlanIndicatorCode } from '../constants/plan-indicators.const';
import { visiblePlansConfig } from '../domain/visible-plan-indicators.util';
import type { PlansConfigDto } from '../dto/plans-config.dto';
import { PLAN_DAYS_LOG_TAG } from '../by-day/constants/plan-days.const';
import { PLAN_MIRROR_JOB_KIND } from '../by-day/constants/plan-mirror.const';
import { periodChangeJournalItems } from '../by-day/domain/plan-journal.util';
import { changedPeriodCodes } from '../by-day/domain/plan-mirror.util';
import { PlanDaysRepository } from '../by-day/services/plan-days.repository';
import { PlanFieldsReader } from '../by-day/services/plan-fields.reader';
import { PlanJournalService } from '../by-day/services/plan-journal.service';
import { PlanMirrorQueue } from '../by-day/services/plan-mirror.queue';
import { PlanRosterService } from '../by-day/services/plan-roster.service';
import { PlansByDayReader } from '../by-day/services/plans-by-day.reader';
import { PlansConfigService } from './plans-config.service';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Сохранение конфига планов (`config/save`) — как на проде (показатели,
 * скрытые настройкой вида отчёта, сохраняют прежние значения) плюс смена
 * периода задания плана показателя:
 *  - планы по дням включены — зеркало полей в очередь (значение поля —
 *    план нового периода по нормам);
 *  - выключены, но у портала уже есть нормы — текущие значения полей этих
 *    показателей у ростера (`PlanRosterService`, то же постраничное чтение,
 *    что у зеркала) пишутся в журнал с новым периодом: при включении поле
 *    «30 на квартал» станет квартальной нормой 30, а не останется месячной.
 *    Сбой этого учёта конфиг не откатывает: warn и тревога.
 * Без bitrix-состояния: инстанс Битрикса — на вызов.
 */
@Injectable()
export class PlanConfigSaveService {
    private readonly logger = new Logger(PlanConfigSaveService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly config: PlansConfigService,
        private readonly viewSettings: ReportViewSettingsReader,
        private readonly settings: PlansByDayReader,
        private readonly repository: PlanDaysRepository,
        private readonly roster: PlanRosterService,
        private readonly journal: PlanJournalService,
        private readonly mirrors: PlanMirrorQueue,
    ) {}

    /** Сохранённый конфиг (видимые порталу показатели). */
    async save(
        domain: string,
        requested: PlansConfigDto,
        savedBy: number | null,
    ): Promise<PlansConfigDto> {
        const [view, before] = await Promise.all([
            this.viewSettings.read(domain),
            this.config.getConfig(domain),
        ]);
        const saved = await this.config.saveConfig(
            domain,
            visiblePlansConfig(requested, view),
        );
        const changed = changedPeriodCodes(before.indicators, saved.indicators);
        if (changed.length) {
            await this.afterPeriodChange(domain, changed, savedBy);
        }
        return visiblePlansConfig(saved, view);
    }

    private async afterPeriodChange(
        domain: string,
        codes: readonly PlanIndicatorCode[],
        savedBy: number | null,
    ): Promise<void> {
        if (await this.settings.enabled(domain)) {
            await this.mirrors.enqueue(domain, PLAN_MIRROR_JOB_KIND.config);
            return;
        }
        await this.journalFields(domain, codes, savedBy);
    }

    /** Выключено, нормы есть: поля ростера → журнал с новым периодом. */
    private async journalFields(
        domain: string,
        codes: readonly PlanIndicatorCode[],
        savedBy: number | null,
    ): Promise<void> {
        try {
            const portalId = await this.repository.requirePortalId(domain);
            if ((await this.repository.countNorms(portalId)) === 0) return;
            const userIds = await this.roster.rosterOf(domain, portalId);
            if (!userIds.length) return;
            const { bitrix } = await this.pbx.init(domain);
            const fields = await new PlanFieldsReader(bitrix).readByIds(
                userIds,
            );
            const items = periodChangeJournalItems(fields, codes);
            await this.journal.record(domain, portalId, items, savedBy);
            this.logger.log(
                `${PLAN_DAYS_LOG_TAG} ${domain}: смена периода плана (${codes.join(', ')}) при выключенных ` +
                    `планах по дням — в журнал значений полей ${items.length}`,
            );
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: конфиг планов сохранён, но смена периода (${codes.join(', ')}) ` +
                    `не записана в журнал планов по дням — ${messageOf(error)}`,
                { telegram: true, domain },
            );
        }
    }
}
