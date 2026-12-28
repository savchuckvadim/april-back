import { Injectable } from '@nestjs/common';
import axios from 'axios';
import type {
    DealFieldDto,
    SmartFieldDto,
} from '@app/konstructor/document-generate/dto/form-field/form-field.dto';
import type { InitSupplyDto } from '../../dto/init-supply.dto';
import type { SupplyReportDto } from '../../dto/supply-fields/supply-fields.dto';

@Injectable()
export class InitSupplyFileService {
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
        const urlParts = url.split('/');
        const filename =
            name ||
            this.getFilenameFromDisposition(
                response.headers?.['content-disposition'] as string | undefined,
            ) ||
            decodeURIComponent(urlParts[urlParts.length - 1]);

        const base64 = fileBuffer.toString('base64');

        return [filename, base64];
    }

    public async downloadBitrixFileAndConvertToBase64(
        url: string,
        name?: string,
    ): Promise<[string, string]> {
        const response = await axios.get(url, {
            responseType: 'arraybuffer', // 👈 обязательно!
        });
        const contentDisposition = response.headers['content-disposition'];
        const filename =
            this.getFilenameFromDisposition(contentDisposition) ||
            `${name}.docx`;

        const fileBuffer = Buffer.from(response.data);

        const base64 = fileBuffer.toString('base64');

        return [filename, base64];
    }

    /**
     * Файл, который уже лежит в поле сделки: фронт присылает относительный
     * `downloadUrl`. Bitrix отдаёт такие ссылки по GET, но легаси-версия на
     * питоне ходила POST-ом — оставляем его запасным вариантом.
     */
    public async downloadPortalFileAndConvertToBase64(
        domain: string,
        downloadUrl: string,
        name?: string,
    ): Promise<[string, string]> {
        const url = downloadUrl.startsWith('http')
            ? downloadUrl
            : `https://${domain}${downloadUrl.startsWith('/') ? '' : '/'}${downloadUrl}`;

        try {
            return await this.downloadBitrixFileAndConvertToBase64(url, name);
        } catch {
            const response = await axios.post(
                url,
                {},
                { responseType: 'arraybuffer' },
            );
            const filename =
                this.getFilenameFromDisposition(
                    response.headers['content-disposition'],
                ) || `${name ?? 'file'}.docx`;
            return [filename, Buffer.from(response.data).toString('base64')];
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
     *    уходит в поля сделки, см. InitSupplyDealFileFieldsService.
     */
    public async resolveFormFile(
        item: SupplyReportDto,
        dto: InitSupplyDto,
    ): Promise<[string, string] | null> {
        const smartUrl = (item.value as SmartFieldDto)?.urlMachine;
        if (smartUrl) {
            return await this.downloadBitrixFileAndConvertToBase64(
                smartUrl,
                item.name,
            );
        }

        // фронт присылает downloadUrl; в DTO поле исторически названо downLoadUrl
        const dealValue = item.value as Partial<DealFieldDto> & {
            downloadUrl?: string;
        };
        const dealUrl = dealValue?.downloadUrl || dealValue?.downLoadUrl;
        if (dealUrl) {
            return await this.downloadPortalFileAndConvertToBase64(
                dto.domain,
                dealUrl,
                item.name,
            );
        }

        const uploaded = dto.files?.find(file => file.code === item.code);
        if (uploaded?.base64) {
            return [uploaded.filename, uploaded.base64];
        }

        return null;
    }

    private getFilenameFromDisposition(
        header: string | undefined,
    ): string | undefined {
        if (!header) {
            return undefined;
        }
        // Пробуем сначала filename*=utf-8''
        const utf8Match = header.match(/filename\*\=utf-8''([^;]+)/i);
        if (utf8Match) {
            return decodeURIComponent(utf8Match[1]);
        }

        // Иначе обычный filename="..."
        const asciiMatch = header.match(/filename="([^"]+)"/i);
        if (asciiMatch) {
            return asciiMatch[1];
        }

        return undefined;
    }
}
