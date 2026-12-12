import {
    DATA_IMPORT_UPLOAD_FALLBACK_NAME,
    recodeUploadFileName,
} from '../services/upload-file-name.util';

describe('recodeUploadFileName', () => {
    const latin1 = (name: string): string =>
        Buffer.from(name, 'utf8').toString('latin1');

    it('кириллица из multer (latin1) восстанавливается', () => {
        const name = 'Шаблон загрузки клиентов (1).xlsx';
        expect(recodeUploadFileName(latin1(name))).toBe(name);
    });

    it('нормальное имя не трогается, повторный вызов безопасен', () => {
        const name = 'Шаблон загрузки клиентов.xlsx';
        expect(recodeUploadFileName(name)).toBe(name);
        expect(recodeUploadFileName(recodeUploadFileName(latin1(name)))).toBe(
            name,
        );
    });

    it('латиница остаётся как есть', () => {
        expect(recodeUploadFileName('clients.csv')).toBe('clients.csv');
    });

    it('настоящий latin1 (не utf8) не портится', () => {
        expect(recodeUploadFileName('café.csv')).toBe('café.csv');
    });

    it('нет имени — запасное', () => {
        expect(recodeUploadFileName(undefined)).toBe(
            DATA_IMPORT_UPLOAD_FALLBACK_NAME,
        );
        expect(recodeUploadFileName('')).toBe(DATA_IMPORT_UPLOAD_FALLBACK_NAME);
    });
});
