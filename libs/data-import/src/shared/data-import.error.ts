/**
 * Ошибка файла импорта целиком (не строки): формат не тот, нет обязательной
 * колонки, слишком много строк. Сообщение — для человека, по-русски:
 * приложение отдаёт его в ответе как есть.
 */
export class DataImportError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DataImportError';
    }
}
