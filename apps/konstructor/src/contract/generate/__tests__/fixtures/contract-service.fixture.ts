import { RqEntity } from '@lib/portal-lib/konstructor/provider';
import { DocumentClientBxRqService } from '../../../../document-generate/bx-client-rq/bx-client-rq.service';
import { DocumentInfoblockService } from '../../../../document-generate/infoblocks/infoblock.service';
import { DocumentProductRowService } from '../../../../document-generate/product-rows/product-row.service';
import { DocumentTotalRowService } from '../../../../document-generate/product-rows/total-row.service';
import { ContractGenerateService } from '../../services/contract-generate.service';
import { ContractRqHeaderService } from '../../services/contract-rq-header.service';
import { ContractRqService } from '../../services/contract-rq.service';
import { ContractSpecificationService } from '../../services/contract-specification.service';

/** Поставщик со всеми реквизитами, которые печатает договор. */
export const providerFixture = (): RqEntity =>
    ({
        id: 12,
        name: 'ООО «Гарант-Сервис»',
        number: '1',
        type: 'org',
        fullname: 'Общество с ограниченной ответственностью «Гарант-Сервис»',
        shortname: 'ООО «Гарант-Сервис»',
        director: 'Петров Пётр Петрович',
        position: 'директор',
        based: 'Устава',
        inn: '2600000000',
        registredAdress:
            '355000, Ставропольский край, г. Ставрополь, ул. Ленина, д. 1',
        email: 'info@garant-service.example',
        phone: '+7 (865) 200-00-00',
        bank: 'ПАО Сбербанк',
        bik: '040702615',
        rs: '40702810000000000001',
        ks: '30101810000000000615',
        bankAdress: 'г. Ставрополь',
        withTax: false,
        qrs: [],
    }) as unknown as RqEntity;

/** Хранилище, которое нужно сервису: чтение шаблона и запись готового файла. */
export interface ContractStorageStub {
    readFile: (path: string) => Promise<Buffer>;
    saveFile: (
        buffer: Buffer,
        name: string,
        type: unknown,
        directory: string,
    ) => Promise<string>;
}

export interface ContractServiceOptions {
    storage: ContractStorageStub;
    provider?: RqEntity | null;
    /** Путь шаблона, который «выбрал» подбор шаблона */
    templatePath?: string;
}

/**
 * Боевой `ContractGenerateService` без БД и Битрикса: расчёт итогов, строк,
 * инфоблоков, реквизитов и шапки — настоящие сервисы; хранилище, поставщик,
 * ссылки на файл, дополнение поставок и выбор шаблона — заглушки. Строки в
 * фикстурах уже несут тексты поставок, поэтому дополнение возвращает их как есть.
 *
 * `ServiceClass` позволяет подставить наследника (dev-скрипт подсматривает
 * теги без данных).
 */
export const createContractService = (
    options: ContractServiceOptions,
    ServiceClass: typeof ContractGenerateService = ContractGenerateService,
): ContractGenerateService => {
    const clientRq = new DocumentClientBxRqService();
    const rqService = new ContractRqService(clientRq);
    const provider =
        options.provider === undefined ? providerFixture() : options.provider;

    return new ServiceClass(
        {
            readFile: options.storage.readFile,
            saveFile: options.storage.saveFile,
            countFilesInDirectory: () => Promise.resolve(0),
        } as never,
        {
            createPublicLink: () => Promise.resolve('/api/files/sample'),
        } as never,
        { get: () => 'https://sample.example' } as never,
        { findById: () => Promise.resolve(provider) } as never,
        new DocumentInfoblockService(),
        new DocumentProductRowService(),
        {
            enrichRows: <T>(rows: T[]) => Promise.resolve(rows),
            enrichRow: <T>(row: T) => Promise.resolve(row),
            enrichPayload: <T>(payload: T) => Promise.resolve(payload),
        } as never,
        new ContractRqHeaderService(rqService),
        rqService,
        new ContractSpecificationService(),
        {
            resolve: () =>
                Promise.resolve({
                    path: options.templatePath ?? 'template.docx',
                    templateId: '1',
                }),
        } as never,
        new DocumentTotalRowService(),
    );
};
