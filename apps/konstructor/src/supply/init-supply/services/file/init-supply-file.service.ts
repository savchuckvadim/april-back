import { Injectable, Logger } from '@nestjs/common';
import axios, { type AxiosResponse } from 'axios';
import {
    FormFieldTypeEnum,
    type DealFieldDto,
    type SmartFieldDto,
} from '@app/konstructor/document-generate/dto/form-field/form-field.dto';
import type { InitSupplyDto } from '../../dto/init-supply.dto';
import type { SupplyReportDto } from '../../dto/supply-fields/supply-fields.dto';
import {
    decodeFileName,
    downloadFailureReason,
    fallbackFileName,
    FormFileError,
    isDownloadTimeout,
    portalFileUrl,
    type FileValue,
    type FormFile,
    type FormFiles,
} from '../../lib/form-files';

/** Портал завис — заявка ждать его не должна: после паузы файл считается не скачанным. */
const PORTAL_DOWNLOAD_TIMEOUT_MS = 30_000;

/**
 * Значение файлового поля формы: файл смарта (`urlMachine`) или сделки
 * (`downloadUrl`; в DTO поле исторически названо downLoadUrl).
 */
type LinkedFileValue = Partial<SmartFieldDto> &
    Partial<DealFieldDto> & { downloadUrl?: string; name?: string };

/** Файл поля; пусто или имя приложенного файла строкой — null. */
const linkedFileOf = (item: SupplyReportDto): LinkedFileValue | null => {
    const value = item.value as LinkedFileValue | string | null;
    return value && typeof value === 'object' ? value : null;
};

/** Файл поля и причина, если по ссылке он не скачался. */
interface LoadedFormFile {
    file: FormFile | null;
    problem?: string;
}

@Injectable()
export class InitSupplyFileService {
    private readonly logger = new Logger(InitSupplyFileService.name);

    public async downloadFileAndConvertToBase64(
        url: string,
        name?: string,
    ): Promise<[string, string]> {
        const response = await axios.get(url, {
            responseType: 'arraybuffer', // получить как бинарный буфер
        });

        const fileBuffer = Buffer.from(response.data, 'binary');

        // Имя: явное → Content-Disposition → хвост URL. Ссылки Laravel
        // кончались именем файла, а у Nest хвост — токен `/api/files/<iv:data>`:
        // файл уходил в поле RPA с именем-токеном, без расширения и с «:»
        // (gsr, 17.11.2026 — поле «Текущий отчёт о поставке» пустое).
        // FileLinkController отдаёт файл через res.download — имя есть в заголовке.
        const urlTail = url.split('/').pop() ?? '';
        const filename =
            name ||
            this.getFilenameFromDisposition(
                response.headers?.['content-disposition'] as string | undefined,
            ) ||
            decodeFileName(urlTail) ||
            urlTail;

        const base64 = fileBuffer.toString('base64');

        return [filename, base64];
    }

    /**
     * Файл, который уже лежит в поле смарта или сделки. Битрикс отдаёт такие
     * ссылки по GET, легаси-версия на питоне ходила POST-ом: он остаётся
     * запасным вариантом, а причиной сбоя считается ответ на GET.
     * `fallbackName` — имя вместе с расширением, если портал его не прислал.
     */
    private async downloadPortalFile(
        domain: string,
        link: string,
        fallbackName: string,
    ): Promise<FileValue> {
        const url = portalFileUrl(domain, link);
        const options = {
            responseType: 'arraybuffer' as const, // 👈 обязательно!
            timeout: PORTAL_DOWNLOAD_TIMEOUT_MS,
        };
        try {
            const response = await axios.get<ArrayBuffer>(url, options);
            return this.toFileValue(response, fallbackName);
        } catch (error) {
            if (isDownloadTimeout(error)) throw error;
            try {
                const response = await axios.post<ArrayBuffer>(
                    url,
                    {},
                    options,
                );
                return this.toFileValue(response, fallbackName);
            } catch {
                throw error;
            }
        }
    }

    /**
     * Файл поля формы «Поставка» (договор, счёт). Источники в порядке
     * приоритета легаси-версии:
     * 1) файл в смарт-процессе (`urlMachine`);
     * 2) файл, уже лежащий в сделке (`downloadUrl`) — в сделку его писать не
     *    надо, он там есть, копируем только дальше (в заявку или в
     *    сервисную сделку);
     * 3) файл, приложенный менеджером в конструкторе (`dto.files`) — он же
     *    уходит в поля сделки, см. InitSupplyDealFileFieldsService. Им же
     *    заменяется файл, который не скачался по ссылке.
     *
     * Файла нет нигде — null. По ссылке не скачался и заменить нечем —
     * ошибка с причиной без самой ссылки.
     */
    public async resolveFormFile(
        item: SupplyReportDto,
        dto: InitSupplyDto,
    ): Promise<FileValue | null> {
        const { file, problem } = await this.loadFormFile(item, dto);
        if (problem) {
            if (!file) throw new Error(problem);
            this.logger.warn(`${dto.domain}, «${item.name}»: ${problem}`);
        }
        return file?.value ?? null;
    }

    /**
     * Все файлы формы разом. Сбой скачивания заявку не отменяет: причина идёт
     * в лог и в `warnings`, файл берётся из `dto.files` или пропускается.
     */
    public async resolveFormFiles(dto: InitSupplyDto): Promise<FormFiles> {
        const items = (dto.supplyReport ?? []).filter(
            item => item.type === FormFieldTypeEnum.FILE,
        );
        const loaded = await Promise.all(
            items.map(item => this.loadFormFile(item, dto)),
        );

        const result: FormFiles = { files: [], warnings: [] };
        loaded.forEach(({ file, problem }, index) => {
            if (file) result.files.push(file);
            if (!problem) return;
            const warning =
                `Файл «${items[index].name}» не скачан: ${problem}. ` +
                (file
                    ? 'В заявку взят файл, приложенный в форме'
                    : 'В заявку он не попал');
            result.warnings.push(warning);
            this.logger.warn(
                `${dto.domain}, сделка ${dto.dealId ?? 'без сделки'}: ${warning}`,
            );
        });
        return result;
    }

    private async loadFormFile(
        item: SupplyReportDto,
        dto: InitSupplyDto,
    ): Promise<LoadedFormFile> {
        let problem: string | undefined;
        try {
            const value = await this.downloadLinked(item, dto.domain);
            if (value) {
                return { file: { code: item.code, value, isLinked: true } };
            }
        } catch (error) {
            problem = downloadFailureReason(error);
        }

        const uploaded = dto.files?.find(file => file.code === item.code);
        if (uploaded?.base64) {
            return {
                file: {
                    code: item.code,
                    value: [uploaded.filename, uploaded.base64],
                    isLinked: false,
                },
                problem,
            };
        }
        // файл в поле есть, а забрать его нечем: молчать об этом нельзя
        if (!problem && linkedFileOf(item)?.id) problem = 'нет ссылки на файл';
        return { file: null, problem };
    }

    /** Файл по ссылке из смарта или сделки; ссылки в значении нет — null. */
    private async downloadLinked(
        item: SupplyReportDto,
        domain: string,
    ): Promise<FileValue | null> {
        const value = linkedFileOf(item);
        const link =
            value?.urlMachine || value?.downloadUrl || value?.downLoadUrl;
        if (!link) return null;
        return await this.downloadPortalFile(
            domain,
            link,
            fallbackFileName(value?.name, item.name),
        );
    }

    /**
     * Ответ портала в `[имя, base64]`. Просроченный ключ Битрикс встречает и
     * кодом 200: страницей входа или JSON с ошибкой. У настоящего файла любого
     * типа есть Content-Disposition, у таких ответов его нет.
     */
    private toFileValue(
        response: AxiosResponse<ArrayBuffer>,
        fallbackName: string,
    ): FileValue {
        const headers = response.headers as Record<string, string | undefined>;
        const disposition = headers['content-disposition'];
        if (
            !disposition &&
            /^(text\/html|application\/json)/i.test(
                headers['content-type'] ?? '',
            )
        ) {
            throw new FormFileError('вместо файла пришла страница портала');
        }
        return [
            this.getFilenameFromDisposition(disposition) || fallbackName,
            Buffer.from(response.data).toString('base64'),
        ];
    }

    private getFilenameFromDisposition(
        header: string | undefined,
    ): string | undefined {
        if (!header) {
            return undefined;
        }
        // сначала filename*=utf-8'', иначе обычный filename="..."
        const utf8Name = header.match(/filename\*=utf-8''([^;]+)/i)?.[1];
        return (
            decodeFileName(utf8Name) || header.match(/filename="([^"]+)"/i)?.[1]
        );
    }
}
