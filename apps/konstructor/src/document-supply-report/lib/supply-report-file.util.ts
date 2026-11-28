import { randomUUID } from 'crypto';
import dayjs from 'dayjs';

/** Форматы файла отчёта о поставке. */
export type SupplyReportFileExtension = 'docx' | 'pdf';

/**
 * Куда и под каким именем кладётся готовый отчёт: Word и PDF лежат рядом, в
 * `konstructor/supply/{year}/{domain}/{userId}` — ровно туда, куда потом
 * смотрит `FileLinkService.getFilePath`. Уникальность живёт в ИМЕНИ файла, а
 * не в подпапке с хэшем: иначе ссылка `/api/files/<token>` отдаёт 404, и
 * init-supply не скачивает отчёт.
 */
export const buildSupplyReportFileTarget = (
    extension: SupplyReportFileExtension,
    domain: string,
    userId: number,
): { fileName: string; subPath: string; year: string } => {
    const year = dayjs().format('YYYY');
    const hash = randomUUID().replace(/-/g, '').substring(0, 8);
    return {
        fileName: `Отчет_о_продаже_${hash}.${extension}`,
        subPath: `konstructor/supply/${year}/${domain}/${userId}`,
        year,
    };
};
