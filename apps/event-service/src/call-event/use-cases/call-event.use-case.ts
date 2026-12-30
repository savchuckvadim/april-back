import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { CallEventSteps } from '../lib/call-event-steps';
import { createCallEventContext } from '../lib/call-event.context';
import { eventDoneText } from '../lib/call-summary.util';
import { ClientFieldsWriter } from '../services/client/client-fields.writer';
import { ClientStateReader } from '../services/client/client-state.reader';
import { MonthReportService } from '../services/month-report/month-report.service';
import { CallReportWriter } from '../services/report/call-report.writer';
import { CallEvent, CallEventStep } from '../types/call-event.type';

/**
 * Обработка отчёта менеджера сервиса.
 *
 *  1. Запись отчёта: задачи, таймлайн, строки «ОРК История».
 *  2. Чтение компании и открытых задач — уже после записи, чтобы следующий
 *     звонок и счётчики учитывали это событие.
 *  3. Поля компании и сделки, карточки «Отчёт за месяц».
 *
 * Сбой — исключение: задание очереди повторится и продолжит с того шага, на
 * котором остановилось (`event.progress`).
 */
@Injectable()
export class CallEventUseCase {
    private readonly logger = new Logger(CallEventUseCase.name);

    constructor(private readonly pbxService: PBXService) {}

    async execute(event: CallEvent): Promise<void> {
        const { domain } = event.dto;
        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const ctx = createCallEventContext(event, portal);
        const steps = new CallEventSteps(event);

        await steps.run(CallEventStep.report, isRepeat =>
            new CallReportWriter(bitrix, ctx).write(isRepeat),
        );
        const client = await new ClientStateReader(bitrix, ctx).load();
        let monthReport = '';
        await this.updateAll([
            () =>
                steps.run(CallEventStep.clientFields, isRepeat =>
                    new ClientFieldsWriter(bitrix, ctx, client).write(isRepeat),
                ),
            async () => {
                monthReport = await new MonthReportService(bitrix, ctx).refresh(
                    client,
                );
            },
        ]);

        this.logger.log(
            eventDoneText(event.dto, [...steps.lines, monthReport]),
            {
                telegram: true,
                domain,
            },
        );
    }

    /** Сбой одного обновления не мешает другому: они не связаны. */
    private async updateAll(
        updates: ReadonlyArray<() => Promise<void>>,
    ): Promise<void> {
        const errors: string[] = [];
        for (const update of updates) {
            try {
                await update();
            } catch (error) {
                errors.push((error as Error).message);
            }
        }
        if (errors.length) throw new Error(errors.join('; '));
    }
}
