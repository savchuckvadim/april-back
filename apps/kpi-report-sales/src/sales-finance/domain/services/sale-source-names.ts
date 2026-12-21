import type { ClosedSalesReportDto } from '../../dto/closed-sales-response.dto';
import { withSaleSourceNames } from '../calc/closed-sales-calc';

/**
 * Названия признаков портала (код → название), среди них — источники
 * продажи. Реализация — EventTagTitlesReader отчёта KPI (каталог
 * `event_tags` настроек «Звонков»); сбой чтения — пустые названия.
 */
export interface SaleSourceTitlesReader {
    read(domain: string): Promise<Readonly<Record<string, string>>>;
}

/**
 * Названия источников продажи в отчёте — только НА ВЫДАЧЕ. В кэше (месяц
 * и итог закрытых продаж) лежат одни коды: итог пишут и вкладка
 * «Финансы», и AI-аналитика, и снимок ссылки — кто бы ни записал, читатель
 * получит названия по сегодняшнему каталогу. Без читателя или без кодов —
 * отчёт как есть.
 */
export async function nameClosedSalesReport(
    report: ClosedSalesReportDto,
    domain: string,
    titles: SaleSourceTitlesReader | undefined,
): Promise<ClosedSalesReportDto> {
    const hasCodes = report.employees.some(employee =>
        employee.deals.some(deal => deal.saleSourceCodes.length),
    );
    if (!titles || !hasCodes) return report;
    const names = await titles.read(domain);
    return {
        ...report,
        employees: report.employees.map(employee => ({
            ...employee,
            deals: withSaleSourceNames(employee.deals, names),
        })),
    };
}
