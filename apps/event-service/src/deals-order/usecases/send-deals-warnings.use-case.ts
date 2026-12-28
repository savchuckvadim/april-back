import { Injectable } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { dealCheckRecipients } from '../lib/deal-check-recipients.util';
import { DealCheckResult } from '../lib/deal-check-summary.util';
import { buildEmployeeReports } from '../lib/employee-reports.util';
import {
    CompanyInfoService,
    DealMessageService,
    DealProblemsService,
    DealWarningsBbcodeFormatterService,
    UserInfoService,
} from '../services';
import { DealProblems } from '../types/deal-warnings.type';

const NO_PROBLEMS_TEXT =
    '[B]Сводка по сотрудникам[/B]\n[color=#2e7d32][b]✅ Нарушений не найдено, всё в порядке.[/b][/color]';

/**
 * Пятничная проверка: каждый ответственный получает список ошибок в своих
 * сделках, получатели сводки — списки всех.
 */
@Injectable()
export class SendDealsWarningsUseCase {
    constructor(
        private readonly dealProblems: DealProblemsService,
        private readonly companyInfo: CompanyInfoService,
        private readonly userInfo: UserInfoService,
        private readonly dealMessage: DealMessageService,
        private readonly formatter: DealWarningsBbcodeFormatterService,
        private readonly appSettings: PortalAppSettingsService,
    ) {}

    async execute(domain: string): Promise<DealCheckResult> {
        const settings = await this.appSettings.resolve(
            domain,
            EnumPortalAppCode.eventService,
        );
        const messages = await this.buildMessages(
            domain,
            await this.dealProblems.find(domain),
        );
        const summary = messages.length
            ? messages.map(({ text }) => text)
            : [NO_PROBLEMS_TEXT];

        const failed: { userId: string; error: string }[] = [];
        // Уволенный или закрывший чат сотрудник не лишает списков остальных.
        const send = async (
            userId: string,
            texts: readonly string[],
        ): Promise<boolean> => {
            try {
                for (const text of texts) {
                    await this.dealMessage.sendToUser(domain, userId, text);
                }
                return true;
            } catch (error) {
                failed.push({ userId, error: (error as Error).message });
                return false;
            }
        };

        let notified = 0;
        for (const { userId, text } of messages) {
            if (await send(userId, [text])) notified++;
        }
        const recipients = dealCheckRecipients(
            domain,
            settings.dealCheckReportUserIds,
        );
        for (const userId of recipients) await send(userId, summary);
        return { employees: messages.length, notified, recipients, failed };
    }

    /** Сообщение каждому ответственному, у которого нашлись ошибки. */
    private async buildMessages(
        domain: string,
        problems: DealProblems,
    ): Promise<{ userId: string; text: string }[]> {
        const reports = buildEmployeeReports(problems);
        const deals = [
            ...problems.emptyFrom,
            ...problems.emptyTo,
            ...problems.duplicateWarnings.flatMap(warning => warning.deals),
        ];
        const companyTitles = await this.companyInfo.getCompanyTitlesMap(
            domain,
            deals.map(deal => String(deal.COMPANY_ID ?? '')),
        );
        const users = await this.userInfo.getUserNamesMap(
            domain,
            reports.map(({ userId }) => userId),
        );
        return reports.map(report => ({
            userId: report.userId,
            text: this.formatter.buildEmployeeMessage(
                domain,
                report,
                companyTitles,
                users.get(report.userId)?.name,
            ),
        }));
    }
}
