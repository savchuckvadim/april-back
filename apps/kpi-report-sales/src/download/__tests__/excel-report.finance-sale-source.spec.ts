import { Workbook, type Worksheet } from 'exceljs';
import {
    DownLoadKpiReportDto,
    EDownloadType,
    FinanceExcelDealRowDto,
} from '../dto/get-excel-report.dto';
import { financeMoneyColumns } from '../lib/excel-finance-columns.util';
import { ExcelReportService } from '../services/excel-report.service';

/**
 * Источник продажи в Excel «Финансы» (21.12.2026): колонка «Источник
 * продажи» после «Тип договора» — только на листе «Продажи»; денежный
 * формат сдвигается вместе с колонками. Лист «Горячие» не меняется.
 */
const TOTALS = {
    dealsCount: 1,
    advanceAmount: 120000,
    paidMonths: 12,
    monthlyAmount: 10000,
    quantity: 1,
    expectedContractAmount: 120000,
};

const deal = (
    over: Partial<FinanceExcelDealRowDto> = {},
): FinanceExcelDealRowDto => ({
    employeeName: 'Иванов Пётр',
    title: 'ООО Ромашка — Гарант',
    statusLabel: '15.12.2026',
    companyName: 'ООО Ромашка',
    clientTypeName: 'Коммерческие',
    contractTypeName: 'Интернет-версия',
    contractStart: '01.01.2027',
    contractEnd: '31.12.2027',
    monthlyAmount: 10000,
    advanceAmount: 120000,
    paidMonths: 12,
    quantity: 1,
    expectedContractAmount: 120000,
    ...over,
});

const dto = (deals: FinanceExcelDealRowDto[]): DownLoadKpiReportDto => ({
    type: EDownloadType.EXCEL,
    date: { from: '2026-12-01', to: '2026-12-31' },
    report: [],
    finance: {
        closed: {
            totals: TOTALS,
            rows: [{ name: 'Иванов Пётр', totals: TOTALS }],
            deals,
        },
        hot: {
            thresholdLabel: 'от Презентации',
            totals: TOTALS,
            deals: [deal({ statusLabel: 'Презентация' })],
        },
    },
});

async function render(input: DownLoadKpiReportDto): Promise<Workbook> {
    const buffer = await new ExcelReportService().generateExcel(input);
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    return workbook;
}

const valuesOf = (sheet: Worksheet, rowNumber: number): unknown[] =>
    (sheet.getRow(rowNumber).values as unknown[]).slice(1);

function rowNumberOf(sheet: Worksheet, text: string): number {
    for (let index = 1; index <= sheet.rowCount; index += 1) {
        if (sheet.getRow(index).getCell(1).value === text) return index;
    }
    return -1;
}

/** Шапка детализации сделок — строка после заголовка «Сделки» / порога. */
function dealsHeadNumber(sheet: Worksheet, title: string): number {
    const titleNumber = rowNumberOf(sheet, title);
    for (let index = titleNumber + 1; index <= sheet.rowCount; index += 1) {
        if (sheet.getRow(index).getCell(1).value === 'Сотрудник') {
            return index;
        }
    }
    return -1;
}

describe('ExcelReportService: источник продажи на листах «Финансы»', () => {
    it('«Продажи»: колонка «Источник продажи» после «Тип договора», несколько — через запятую, пусто — «—»', async () => {
        const workbook = await render(
            dto([
                deal({ saleSourceNames: ['Юрфорум', 'ХО'] }),
                deal({ saleSourceNames: [] }),
                deal(),
            ]),
        );
        const sheet = workbook.getWorksheet('Финансы — Продажи')!;
        const head = dealsHeadNumber(sheet, 'Сделки');

        const headValues = valuesOf(sheet, head);
        expect(headValues.slice(4, 7)).toEqual([
            'Тип клиента',
            'Тип договора',
            'Источник продажи',
        ]);
        expect(headValues).toHaveLength(14);
        expect(valuesOf(sheet, head + 1)[6]).toBe('Юрфорум, ХО');
        expect(valuesOf(sheet, head + 2)[6]).toBe('—');
        expect(valuesOf(sheet, head + 3)[6]).toBe('—');
    });

    it('«Продажи»: денежный формат — на сдвинутых колонках', async () => {
        const workbook = await render(dto([deal({ saleSourceNames: ['ХО'] })]));
        const sheet = workbook.getWorksheet('Финансы — Продажи')!;
        const row = sheet.getRow(dealsHeadNumber(sheet, 'Сделки') + 1);

        for (const column of financeMoneyColumns(true)) {
            expect(row.getCell(column).numFmt).toBe('#,##0');
        }
        expect(row.getCell(7).numFmt).toBeUndefined();
    });

    it('«Горячие»: колонки без источника — как раньше', async () => {
        const workbook = await render(dto([deal()]));
        const sheet = workbook.getWorksheet('Финансы — Горячие')!;
        const head = dealsHeadNumber(sheet, 'Горячие клиенты — от Презентации');

        const headValues = valuesOf(sheet, head);
        expect(headValues).toHaveLength(13);
        expect(headValues).not.toContain('Источник продажи');
    });

    it('сдвиг денежных колонок: без источника 9/10/13, с источником 10/11/14', () => {
        expect(financeMoneyColumns(false)).toEqual([9, 10, 13]);
        expect(financeMoneyColumns(true)).toEqual([10, 11, 14]);
    });
});
