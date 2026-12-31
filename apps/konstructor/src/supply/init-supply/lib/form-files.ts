/** `[имя, base64]`: в таком виде файл принимают поля Битрикса. */
export type FileValue = [string, string];

/** Файл поля формы «Поставка» (договор, счёт), уже с содержимым. */
export interface FormFile {
    code: string;
    value: FileValue;
    /** Скачан по ссылке из сделки или смарта; приложенные лежат в `dto.files`. */
    isLinked: boolean;
}

/** Файлы формы, скачанные один раз на заявку: для полей RPA и для Диска. */
export interface FormFiles {
    files: FormFile[];
    /** Что не скачалось по ссылке. Пишутся без самой ссылки: в ней ключ доступа. */
    warnings: string[];
}

/**
 * Сбой с файлом, причину которого видит менеджер: текст здесь свой, ссылки и
 * ключа доступа в нём нет.
 */
export class FormFileError extends Error {}

/**
 * Адрес файла поля. Ссылку присылает браузер, а открывает сервер, поэтому
 * принимается только портал заявки: чужой адрес мог бы вести во внутреннюю
 * сеть. У сделки ссылка относительная, у смарта полная.
 */
export const portalFileUrl = (domain: string, link: string): string => {
    const portal = new URL(`https://${domain}`);
    let url: URL;
    try {
        url = new URL(link, portal);
    } catch {
        throw new FormFileError('ссылка на файл не разобрана');
    }
    if (url.origin !== portal.origin) {
        throw new FormFileError('ссылка ведёт не на портал');
    }
    return url.toString();
};

/** Портал не ответил за отведённое время: второй запрос ждал бы столько же. */
export const isDownloadTimeout = (error: unknown): boolean => {
    const { code } = (error ?? {}) as { code?: unknown };
    return code === 'ECONNABORTED' || code === 'ETIMEDOUT';
};

/**
 * Причина, по которой файл не скачался. Собирается из статуса и кода: в
 * ошибке axios лежат адрес запроса и тело ответа, а в адресе временный ключ
 * доступа. Ни в лог, ни в ответ они попасть не должны.
 */
export const downloadFailureReason = (error: unknown): string => {
    if (error instanceof FormFileError) return error.message;
    const { response, code } = (error ?? {}) as {
        response?: { status?: unknown };
        code?: unknown;
    };
    if (typeof response?.status === 'number') {
        return `портал ответил кодом ${response.status}`;
    }
    return typeof code === 'string'
        ? `портал не ответил (${code})`
        : 'файл не прочитан';
};

/** Имя файла из адреса или заголовка; битая кодировка — undefined. */
export const decodeFileName = (
    encoded: string | undefined,
): string | undefined => {
    if (!encoded) return undefined;
    try {
        return decodeURIComponent(encoded);
    } catch {
        return undefined;
    }
};

/**
 * Расширение в конце имени. Хотя бы одна буква обязательна, иначе за
 * расширение сойдёт дата или номер: «Договор № 15.11».
 */
const FILE_EXTENSION = /\.(?=[a-z\d]*[a-z])[a-z\d]{2,5}$/i;

/**
 * Имя на случай, когда портал не прислал его в заголовке: настоящее имя файла
 * из значения поля, а без него — название поля с расширением Word.
 */
export const fallbackFileName = (
    valueName: unknown,
    fieldName: string,
): string => {
    const name = typeof valueName === 'string' ? valueName.trim() : '';
    return FILE_EXTENSION.test(name) ? name : `${fieldName}.docx`;
};
