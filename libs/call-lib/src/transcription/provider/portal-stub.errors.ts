/**
 * Распознавание вернуло запись-заглушку портала вместо разговора (ноябрь
 * 2026). Постоянная ошибка для Bull: задание не повторяется само — звонок
 * снова берёт сканер, когда портал дообработает запись (через выдержку
 * после конца звонка), пока заглушек не набралось на лимит.
 */
export class PortalStubTranscriptError extends Error {
    readonly name = 'PortalStubTranscriptError';

    constructor(
        label: string,
        readonly attempt: number,
        readonly limit: number,
    ) {
        super(
            `Портал отдал вместо записи звонка заглушку (${label}), попытка ${attempt} из ${limit} — расшифровки нет, ` +
                (attempt >= limit
                    ? 'повторные попытки остановлены'
                    : 'звонок возьмётся следующим обходом'),
        );
    }
}
