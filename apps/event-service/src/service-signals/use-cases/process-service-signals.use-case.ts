import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { requireOrkHistoryList } from '../../ork-history';
import { NO_SIGNAL_GROUPS_TEXT } from '../consts/service-signals.const';
import {
    resolveSignalGroupIds,
    signalWindow,
} from '../lib/signal-settings.util';
import { formatSignalRun } from '../lib/signal-summary.util';
import { ProcessedSignalsReader } from '../services/processed-signals.reader';
import { SignalLinksResolver } from '../services/signal-links.resolver';
import { SignalReportStore } from '../services/signal-report.store';
import { SignalTaskReader } from '../services/signal-task.reader';
import { SignalWriter } from '../services/signal.writer';

const DAY_SEC = 24 * 60 * 60;

/**
 * Один запуск по порталу: новые задачи «Сервисный сигнал» получают связи с
 * контактом и сделкой и строку «Создан» в «ОРК История».
 *
 * Отметки «где остановились» нет: задачи читаются окном, обработанные
 * узнаются по строкам истории. Пропущенный запуск догоняет следующий.
 */
@Injectable()
export class ProcessServiceSignalsUseCase {
    private readonly logger = new Logger(ProcessServiceSignalsUseCase.name);

    constructor(
        private readonly pbxService: PBXService,
        private readonly appSettings: PortalAppSettingsService,
        private readonly reports: SignalReportStore,
    ) {}

    async execute(domain: string, now: Date = new Date()): Promise<void> {
        const settings = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.eventService,
        );
        // Выключили, пока задание стояло в очереди.
        if (!settings.signalsEnabled) return;

        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const list = requireOrkHistoryList(portal);
        const groupIds = resolveSignalGroupIds(
            settings.signalsTaskGroupIds,
            portal,
        );
        if (!groupIds.length) throw new Error(NO_SIGNAL_GROUPS_TEXT);

        const window = signalWindow(settings.signalsLookbackHours, now);
        const signals = await new SignalTaskReader(bitrix).load(
            groupIds,
            window,
        );
        if (!signals.length) return;

        const isProcessed = await new ProcessedSignalsReader(bitrix, list).load(
            window.from,
        );
        const fresh = signals.filter(signal => !isProcessed(signal));
        const reportTtl =
            Math.ceil((now.getTime() - window.from.getTime()) / 1000) + DAY_SEC;

        // В пробном режиме показываем и записанные старым обработчиком:
        // сводку сверяют со всеми задачами, а не только с пропущенными.
        const dryRun = settings.signalsDryRun;
        const pending = (dryRun ? signals : fresh).filter(
            signal => signal.companyId !== null,
        );
        const linked = await new SignalLinksResolver(bitrix, portal).resolve(
            dryRun
                ? await this.reports.takeNew(
                      domain,
                      'trial',
                      pending,
                      reportTtl,
                  )
                : pending,
        );
        const { written, failed } = dryRun
            ? { written: linked, failed: [] }
            : await new SignalWriter(bitrix, list).write(linked, now);

        const summary = formatSignalRun({
            domain,
            dryRun,
            written: written.filter(signal => !isProcessed(signal)),
            existing: written.filter(isProcessed),
            withoutCompany: await this.reports.takeNew(
                domain,
                'no-company',
                fresh.filter(signal => signal.companyId === null),
                reportTtl,
            ),
            failed: await this.reports.takeNew(
                domain,
                'failed',
                failed,
                reportTtl,
            ),
        });
        if (summary) this.logger.log(summary, { telegram: true, domain });
    }
}
