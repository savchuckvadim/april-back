import { Test } from '@nestjs/testing';
import { PBXService } from '@lib/pbx';
import { InitSupplyDto, InitSupplyFlow } from '../dto/init-supply.dto';
import { InitSupplyUseCase } from '../init-supply.use-case';
import {
    InitSupplyDiskParams,
    InitSupplyDiskResult,
    InitSupplyDiskService,
} from '../services/disk/init-supply-disk.service';
import { InitSupplyDealFileFieldsService } from '../services/file/init-supply-deal-file-fields.service';
import { InitSupplyFileService } from '../services/file/init-supply-file.service';
import type { FormFile, FormFiles } from '../lib/form-files';
import { InitSupplyRpaFieldsService } from '../services/rpa-fields/init-supply-rpa-fields.service';
import {
    InitSupplyContactsResult,
    InitSupplyContactsService,
} from '../services/contacts/init-supply-contacts.service';
import { InitSupplyTimelineCommentService } from '../services/rpa-timeline-comment/init-supply-timeline-comment.service';
import { RpaTimelineSyncService } from '../services/rpa-timeline-comment/rpa-timeline-sync.service';
import { SupplyTimelinesService } from '../services/rpa-timeline-comment/supply-timelines.service';
import { FakeRpaTimeline } from './rpa-timeline.fixture';
import { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import { ComplectModeEnum } from '../../../modules/inner-deal/type/complect-composition.type';
import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { SalesDocumentFlowService } from '../../../modules/sales-document-flow/services/sales-document-flow.service';
import {
    DispatchMock,
    eventOfCall,
    failingDispatch,
    okDispatch,
} from '../../../modules/sales-document-flow/__tests__/sales-document.fixtures';

interface DealCommentRequest {
    ENTITY_ID: number;
    ENTITY_TYPE: string;
    COMMENT: string;
    AUTHOR_ID: string;
}

const FOLDER_URL = 'https://gsr.bitrix24.ru/workgroups/group/12/disk/path/300/';
const DISK_OK: InitSupplyDiskResult = {
    folderUrl: FOLDER_URL,
    fileNames: ['Отчёт.docx', 'Договор 1.docx', 'Договор 1 (1).docx'],
};
const RPA_LINK = 'https://gsr.bitrix24.ru/rpa/item/9/77/';

const ENTITY_TYPE_ID = 1046;

/** Стадия варианта по умолчанию: черновик в воронке №3. */
const DRAFT_STAGE = `DT${ENTITY_TYPE_ID}_3:DRAFT`;

interface ItemUpdateFields {
    stageId: string;
}

/**
 * Шаги заявки: RPA → участники → файлы сделки → Диск → записи ленты RPA →
 * комментарий сделки. Диск дополняет заявку: ссылка на папку идёт в ленту,
 * сбой Диска или ленты заявку не роняет.
 *
 * Варианты сделки: `dealVariants` — строки слепков сделки (listVariants),
 * `stageById` — текущая стадия элемента смарта; по умолчанию черновик.
 * `periodSnapshot` — слепок следующего периода (findByServiceSmartId).
 */
const setup = async (
    options: {
        disk?: InitSupplyDiskResult;
        entriesError?: Error;
        dealCommentError?: Error;
        dealFileFields?: Record<string, { fileData: [string, string] }>;
        dealVariants?: { smartId: number }[];
        stageById?: Record<number, string>;
        listVariantsError?: Error;
        periodSnapshot?: { rows: string } | null;
        periodSnapshotError?: Error;
        failItemUpdateFor?: number;
        dispatch?: DispatchMock;
        contacts?: InitSupplyContactsResult;
        formFiles?: FormFiles;
    } = {},
) => {
    const {
        disk = DISK_OK,
        entriesError,
        dealCommentError,
        dealFileFields = {},
        dealVariants = [],
        stageById = {},
        listVariantsError,
        periodSnapshot = null,
        periodSnapshotError,
        failItemUpdateFor,
        dispatch = okDispatch(),
        contacts = { contactIds: [], linked: [], warnings: [] },
        formFiles = { files: [], warnings: [] },
    } = options;

    const rpaAdd = jest
        .fn()
        .mockResolvedValue({ result: { item: { id: 77 } } });
    const rpaUpdate = jest
        .fn()
        .mockResolvedValue({ result: { item: { id: 55 } } });
    const rpaTimeline = new FakeRpaTimeline();
    const addTimelineComment = jest.fn<Promise<void>, [DealCommentRequest]>(
        () =>
            dealCommentError
                ? Promise.reject(dealCommentError)
                : Promise.resolve(),
    );
    const dealUpdate = jest.fn().mockResolvedValue({});
    const saveToDisk = jest.fn<
        Promise<InitSupplyDiskResult>,
        [InitSupplyDiskParams]
    >(() => Promise.resolve(disk));

    const itemGet = jest.fn<Promise<unknown>, [string, string, string[]]>(id =>
        Promise.resolve({
            result: {
                item: {
                    id: Number(id),
                    stageId: stageById[Number(id)] ?? DRAFT_STAGE,
                },
            },
        }),
    );
    const itemUpdate = jest.fn<
        Promise<unknown>,
        [number, number, ItemUpdateFields]
    >(id =>
        id === failItemUpdateFor
            ? Promise.reject(new Error('Битрикс отказал'))
            : Promise.resolve({ result: { item: { id } } }),
    );
    const syncContacts = jest.fn<
        Promise<InitSupplyContactsResult>,
        [InitSupplyDto, unknown]
    >(() => Promise.resolve(contacts));
    const getRpaFields = jest.fn<
        Promise<object>,
        [
            InitSupplyDto,
            unknown,
            unknown,
            readonly number[],
            readonly FormFile[],
        ]
    >(() => Promise.resolve({}));
    const listVariants = jest.fn<
        Promise<{ smartId: number }[]>,
        [string, number]
    >(() =>
        listVariantsError
            ? Promise.reject(listVariantsError)
            : Promise.resolve(dealVariants),
    );
    const findByServiceSmartId = jest.fn<
        Promise<{ rows: string } | null>,
        [string, number]
    >(() =>
        periodSnapshotError
            ? Promise.reject(periodSnapshotError)
            : Promise.resolve(periodSnapshot),
    );

    const moduleRef = await Test.createTestingModule({
        providers: [
            InitSupplyUseCase,
            {
                provide: PBXService,
                useValue: {
                    init: jest.fn().mockResolvedValue({
                        bitrix: {
                            ...rpaTimeline.bitrix(),
                            rpaItem: { add: rpaAdd, update: rpaUpdate },
                            timeline: { addTimelineComment },
                            deal: { update: dealUpdate },
                            item: { get: itemGet, update: itemUpdate },
                        },
                        PortalModel: {
                            getRpaByCode: () => ({ bitrixId: 9 }),
                            getSmartByType: () => ({
                                entityTypeId: ENTITY_TYPE_ID,
                            }),
                        },
                    }),
                },
            },
            {
                provide: InitSupplyRpaFieldsService,
                useValue: { getRpaFields },
            },
            {
                provide: InitSupplyContactsService,
                useValue: { sync: syncContacts },
            },
            {
                provide: InitSupplyTimelineCommentService,
                useValue: {
                    getTimelineEntries: jest.fn(
                        (_dto: InitSupplyDto, title: string) =>
                            entriesError
                                ? Promise.reject(entriesError)
                                : Promise.resolve([
                                      {
                                          key: 'main',
                                          title,
                                          description: '[b]Набор[/b]',
                                      },
                                  ]),
                    ),
                },
            },
            SupplyTimelinesService,
            RpaTimelineSyncService,
            {
                provide: InitSupplyFileService,
                useValue: {
                    resolveFormFiles: jest.fn().mockResolvedValue(formFiles),
                },
            },
            {
                provide: InitSupplyDealFileFieldsService,
                useValue: { get: jest.fn().mockReturnValue(dealFileFields) },
            },
            { provide: InitSupplyDiskService, useValue: { save: saveToDisk } },
            {
                provide: InnerDealService,
                useValue: { listVariants, findByServiceSmartId },
            },
            // поток продаж: настоящий сервис постановки, очередь подменена
            SalesDocumentFlowService,
            { provide: QueueDispatcherService, useValue: { dispatch } },
        ],
    }).compile();

    return {
        useCase: moduleRef.get(InitSupplyUseCase),
        rpaAdd,
        rpaUpdate,
        rpaTimeline,
        addTimelineComment,
        dealUpdate,
        saveToDisk,
        itemUpdate,
        listVariants,
        findByServiceSmartId,
        dispatch,
        syncContacts,
        getRpaFields,
    };
};

const dtoOf = (over: Partial<InitSupplyDto> = {}): InitSupplyDto =>
    Object.assign(new InitSupplyDto(), {
        domain: 'gsr.bitrix24.ru',
        dealId: 35018,
        companyId: 32442,
        userId: 12,
        rpa_id: null,
        flow: InitSupplyFlow.SUPPLY,
        ...over,
    });

describe('InitSupplyUseCase: документы заявки на Диске', () => {
    it('поставка: запись «Документы поставки» в ленте RPA со ссылкой на папку и списком файлов', async () => {
        const { useCase, rpaTimeline, saveToDisk, rpaAdd } = await setup();
        const dto = dtoOf();

        const result = await useCase.initSupply(dto);

        expect(saveToDisk).toHaveBeenCalledWith({
            dto,
            rpaId: 77,
            formFiles: [],
        });
        expect(rpaAdd.mock.invocationCallOrder[0]).toBeLessThan(
            saveToDisk.mock.invocationCallOrder[0],
        );
        expect(rpaTimeline.addComment).toHaveBeenCalledTimes(2);
        for (const [request] of rpaTimeline.addComment.mock.calls) {
            expect(request).toMatchObject({ typeId: 9, itemId: 77 });
        }
        const [page] = rpaTimeline.texts();
        expect(rpaTimeline.titles()[0]).toBe('Документы поставки');
        expect(page).toContain(`[url=${FOLDER_URL}]Папка на Диске[/url]`);
        expect(page).not.toMatch(/<[a-z]/);
        for (const name of DISK_OK.fileNames) {
            expect(page).toContain(`• ${name}`);
        }
        expect(result.diskFolderUrl).toBe(FOLDER_URL);
        expect(result.diskWarning).toBeUndefined();
        expect(result.timelineWarning).toBeUndefined();
    });

    it('ссылка на папку стоит над составом: лента показывает новые записи сверху', async () => {
        const { useCase, rpaTimeline } = await setup();

        await useCase.initSupply(dtoOf());

        expect(rpaTimeline.titles()).toEqual([
            'Документы поставки',
            'Поставка',
        ]);
        expect(rpaTimeline.listAll).not.toHaveBeenCalled();
    });

    it('заголовок записи ведёт в сделку, без сделки в саму заявку', async () => {
        const withDeal = await setup();
        await withDeal.useCase.initSupply(dtoOf());
        expect(withDeal.rpaTimeline.texts()[1]).toMatch(
            /^\[b\]\[url=https:\/\/gsr\.bitrix24\.ru\/crm\/deal\/details\/35018\/#kst-main\.[0-9a-f]{8}\]Поставка\[\/url\]\[\/b\]\n/,
        );

        const withoutDeal = await setup();
        await withoutDeal.useCase.initSupply(dtoOf({ dealId: null }));
        expect(withoutDeal.rpaTimeline.texts()[1]).toContain(
            `[url=${RPA_LINK}#kst-main.`,
        );
        expect(withoutDeal.addTimelineComment).not.toHaveBeenCalled();
    });

    it('повторная отправка той же заявки: записи прежние, второго комплекта рядом нет', async () => {
        const { useCase, rpaTimeline } = await setup();
        await useCase.initSupply(dtoOf());
        const before = rpaTimeline.texts();

        await useCase.initSupply(dtoOf({ rpa_id: 77 }));

        expect(rpaTimeline.texts()).toEqual(before);
        expect(rpaTimeline.updateComment).not.toHaveBeenCalled();
    });

    it('состав не собрался: заявка создана, папка и ссылка в ленте сделки, причина в ответе', async () => {
        const { useCase, rpaTimeline, addTimelineComment } = await setup({
            entriesError: new Error('поставщик не найден'),
        });

        const result = await useCase.initSupply(dtoOf());

        expect(result.id_rpa).toBe(77);
        expect(result.timelineWarning).toBe(
            'Состав не записан в ленту заявки: поставщик не найден',
        );
        expect(rpaTimeline.titles()).toEqual([]);
        expect(addTimelineComment).toHaveBeenCalledTimes(1);
    });

    it('лента сделки не приняла ссылку: заявка создана, причина в ответе', async () => {
        const { useCase, rpaTimeline } = await setup({
            dealCommentError: new Error('Access denied'),
        });

        const result = await useCase.initSupply(dtoOf());

        expect(result.id_rpa).toBe(77);
        expect(result.timelineWarning).toBe(
            'Ссылка на заявку не добавлена в ленту сделки: Access denied',
        );
        expect(rpaTimeline.titles()).toHaveLength(2);
    });

    // gsr 25.11: Битрикс отдаёт DETAIL_URL с пробелом, пробел вырезался —
    // «…/Перезаключение2071» вёл на страницу групп
    it('папка с пробелом в имени: адрес закодирован, а не обрезан', async () => {
        const folderUrl =
            'https://gsr.bitrix24.ru/workgroups/group/41/disk/path/182917/Перезаключение 2071';
        const encoded =
            'https://gsr.bitrix24.ru/workgroups/group/41/disk/path/182917/%D0%9F%D0%B5%D1%80%D0%B5%D0%B7%D0%B0%D0%BA%D0%BB%D1%8E%D1%87%D0%B5%D0%BD%D0%B8%D0%B5%202071';
        const { useCase, rpaTimeline, addTimelineComment } = await setup({
            disk: { ...DISK_OK, folderUrl },
        });

        await useCase.initSupply(dtoOf({ flow: InitSupplyFlow.RENEWAL }));

        const [comment] = addTimelineComment.mock.calls[0];
        expect(comment.COMMENT).toContain(`<a href="${encoded}"`);
        expect(rpaTimeline.texts()[0]).toContain(`[url=${encoded}]`);
    });

    it('комментарий сделки: ссылка на заявку и ссылка на папку Диска', async () => {
        const { useCase, addTimelineComment } = await setup();

        await useCase.initSupply(dtoOf());

        expect(addTimelineComment).toHaveBeenCalledTimes(1);
        const [comment] = addTimelineComment.mock.calls[0];
        expect(comment).toMatchObject({
            ENTITY_ID: 35018,
            ENTITY_TYPE: 'deal',
            AUTHOR_ID: '12',
        });
        expect(comment.COMMENT).toBe(
            `📝 <a href="${RPA_LINK}"  target="_blank">Поставка</a>\n` +
                `📁 <a href="${FOLDER_URL}" target="_blank">Папка на Диске</a>`,
        );
    });

    it('перезаключение: заголовок страницы и подпись другие, flow идёт в сервис Диска', async () => {
        const { useCase, rpaTimeline, addTimelineComment, saveToDisk } =
            await setup();
        const dto = dtoOf({ flow: InitSupplyFlow.RENEWAL });

        await useCase.initSupply(dto);

        expect(saveToDisk).toHaveBeenCalledWith({
            dto,
            rpaId: 77,
            formFiles: [],
        });
        expect(rpaTimeline.titles()).toEqual([
            'Документы перезаключения',
            'Перезаключение',
        ]);
        const [comment] = addTimelineComment.mock.calls[0];
        expect(comment.COMMENT).toContain('>Перезаключение</a>');
        expect(comment.COMMENT).toContain('Папка на Диске');
    });

    it('обновление заявки: документы идут в Диск с тем же id заявки', async () => {
        const { useCase, rpaAdd, rpaUpdate, saveToDisk } = await setup();
        const dto = dtoOf({ rpa_id: 55 });

        await useCase.initSupply(dto);

        expect(rpaUpdate).toHaveBeenCalledTimes(1);
        expect(rpaAdd).not.toHaveBeenCalled();
        expect(saveToDisk).toHaveBeenCalledWith({
            dto,
            rpaId: 55,
            formFiles: [],
        });
    });

    it('сбой Диска: заявка создана, diskFolderUrl null, причина в ответе, состав в ленте', async () => {
        const warning = 'Документы не загружены на Диск: нет хранилища';
        const { useCase, rpaTimeline, addTimelineComment, rpaAdd } =
            await setup({
                disk: { folderUrl: null, fileNames: [], warning },
            });

        const result = await useCase.initSupply(dtoOf());

        expect(rpaAdd).toHaveBeenCalledTimes(1);
        expect(result.id_rpa).toBe(77);
        expect(result.diskFolderUrl).toBeNull();
        expect(result.diskWarning).toBe(warning);
        expect(rpaTimeline.titles()).toEqual(['Поставка']);
        const [comment] = addTimelineComment.mock.calls[0];
        expect(comment.COMMENT).toBe(
            `📝 <a href="${RPA_LINK}"  target="_blank">Поставка</a>`,
        );
    });

    it('Диск принял не всё: ссылка и причина приходят вместе', async () => {
        const { useCase } = await setup({
            disk: {
                folderUrl: FOLDER_URL,
                fileNames: ['Отчёт.docx'],
                warning: 'Документы загружены на Диск не полностью: «Счёт.pdf»',
            },
        });

        const result = await useCase.initSupply(dtoOf());

        expect(result.diskFolderUrl).toBe(FOLDER_URL);
        expect(result.diskWarning).toContain('не полностью');
    });

    it('лента заявки не принимает записи: заявка цела, причина в ответе, комментарий сделки уходит', async () => {
        const { useCase, rpaTimeline, addTimelineComment } = await setup();
        rpaTimeline.addComment.mockRejectedValue(new Error('RPA отказала'));

        const result = await useCase.initSupply(
            dtoOf({ compositionMode: ComplectModeEnum.COMPARE }),
        );

        expect(result.id_rpa).toBe(77);
        expect(result.timelineWarning).toContain('RPA отказала');
        expect(result.diskWarning).toBeUndefined();
        expect(addTimelineComment).toHaveBeenCalledTimes(1);
    });

    it('прежний фронт timelineWarning не читает: сбой ленты виден ему среди замечаний о Диске', async () => {
        const { useCase, rpaTimeline } = await setup();
        rpaTimeline.addComment.mockRejectedValue(new Error('RPA отказала'));

        const result = await useCase.initSupply(dtoOf());

        expect(result.diskWarning).toBe(result.timelineWarning);
        expect(result.diskWarning).toContain('RPA отказала');
    });

    it('договор по ссылке скачан один раз: тот же файл идёт в заявку и на Диск', async () => {
        const files: FormFile[] = [
            {
                code: 'current_contract',
                value: ['Договор.pdf', 'RA=='],
                isLinked: true,
            },
        ];
        const { useCase, getRpaFields, saveToDisk } = await setup({
            formFiles: { files, warnings: [] },
        });

        await useCase.initSupply(dtoOf());

        expect(getRpaFields.mock.calls[0][4]).toBe(files);
        expect(saveToDisk.mock.calls[0][0].formFiles).toBe(files);
    });

    it('файл по ссылке не скачался: заявка создана, причины файла и Диска приходят вместе', async () => {
        const { useCase, rpaAdd } = await setup({
            formFiles: {
                files: [],
                warnings: ['Файл «Текущий договор» не скачан по ссылке'],
            },
            disk: { ...DISK_OK, warning: 'Диск принял не всё' },
        });

        const result = await useCase.initSupply(dtoOf());

        expect(rpaAdd).toHaveBeenCalledTimes(1);
        expect(result.id_rpa).toBe(77);
        expect(result.diskWarning).toBe(
            'Файл «Текущий договор» не скачан по ссылке; Диск принял не всё',
        );
    });

    it('ответ без пользовательских полей заявки: в файловых ссылки с ключом', async () => {
        const { useCase, rpaAdd } = await setup();
        rpaAdd.mockResolvedValue({
            result: {
                item: {
                    id: 77,
                    typeId: 9,
                    stageId: 3,
                    name: 'Поставка',
                    UF_RPA_9_CONTRACT: {
                        id: 5,
                        urlMachine: 'https://gsr.bitrix24.ru/rest/1/secret/',
                    },
                },
            },
        });

        const result = await useCase.initSupply(dtoOf());

        expect(result.id_rpa).toBe(77);
        expect(result.rpaResponse).toEqual({
            id: 77,
            typeId: 9,
            stageId: 3,
            name: 'Поставка',
        });
        expect(JSON.stringify(result)).not.toContain('secret');
    });

    it('файловые поля сделки заполняются как раньше', async () => {
        const fields: Record<string, { fileData: [string, string] }> = {
            UF_CRM_CONTRACT: { fileData: ['Д.docx', 'QQ=='] },
        };
        const { useCase, dealUpdate } = await setup({ dealFileFields: fields });

        const result = await useCase.initSupply(dtoOf());

        expect(dealUpdate).toHaveBeenCalledWith(35018, fields);
        expect(result.dealFileFields).toEqual(['UF_CRM_CONTRACT']);
    });

    it('без пользователя ленты не пишутся, документы на Диск всё равно уходят', async () => {
        const { useCase, rpaTimeline, addTimelineComment, saveToDisk } =
            await setup();

        const result = await useCase.initSupply(dtoOf({ userId: null }));

        expect(saveToDisk).toHaveBeenCalledTimes(1);
        expect(rpaTimeline.addComment).not.toHaveBeenCalled();
        expect(addTimelineComment).not.toHaveBeenCalled();
        expect(result.diskFolderUrl).toBe(FOLDER_URL);
    });
});

/** Участник заявки: из варианта нужен только элемент смарта. */
const participant = (variantSmartId: number): DocumentVariantDto =>
    Object.assign(new DocumentVariantDto(), { variantSmartId });

/** Стадии, которые заявка выставила вариантам: id элемента → суффикс стадии. */
const stagesSet = (
    itemUpdate: jest.Mock<Promise<unknown>, [number, number, ItemUpdateFields]>,
): Record<number, string> =>
    Object.fromEntries(
        itemUpdate.mock.calls.map(([id, , fields]) => [
            id,
            fields.stageId.split(':')[1],
        ]),
    );

/**
 * В поставку идут варианты, которые менеджер продаёт (`variants` заявки):
 * они получают стадию «Поставка». Остальные варианты сделки закрываются
 * стадией «Не состоялся».
 */
describe('InitSupplyUseCase: варианты сделки при поставке', () => {
    const TWO_VARIANTS = [{ smartId: 5001 }, { smartId: 5002 }];

    it('в запросе один вариант из двух — он в «Поставке», второй закрыт «Не состоялся»', async () => {
        const { useCase, itemUpdate, listVariants } = await setup({
            dealVariants: TWO_VARIANTS,
        });

        const result = await useCase.initSupply(
            dtoOf({ variants: [participant(5001)] }),
        );

        expect(listVariants).toHaveBeenCalledWith('gsr.bitrix24.ru', 35018);
        expect(stagesSet(itemUpdate)).toEqual({
            5001: 'SUPPLY',
            5002: 'FAILED',
        });
        expect(result.closedVariantIds).toEqual([5002]);
        expect(result.id_rpa).toBe(77);
    });

    it('закрытие идёт после перевода участников в «Поставку»', async () => {
        const { useCase, itemUpdate } = await setup({
            dealVariants: TWO_VARIANTS,
        });

        await useCase.initSupply(dtoOf({ variants: [participant(5001)] }));

        const order = itemUpdate.mock.calls.map(([id, , fields]) => [
            id,
            fields.stageId.split(':')[1],
        ]);
        expect(order).toEqual([
            [5001, 'SUPPLY'],
            [5002, 'FAILED'],
        ]);
    });

    it('в запросе оба варианта — никто не закрыт', async () => {
        const { useCase, itemUpdate } = await setup({
            dealVariants: TWO_VARIANTS,
        });

        const result = await useCase.initSupply(
            dtoOf({ variants: [participant(5001), participant(5002)] }),
        );

        expect(stagesSet(itemUpdate)).toEqual({
            5001: 'SUPPLY',
            5002: 'SUPPLY',
        });
        expect(result.closedVariantIds).toBeUndefined();
    });

    it('запрос без вариантов ничего не закрывает и варианты сделки не читает', async () => {
        const { useCase, itemUpdate, listVariants } = await setup({
            dealVariants: TWO_VARIANTS,
        });

        const withoutField = await useCase.initSupply(dtoOf());
        const emptyList = await useCase.initSupply(dtoOf({ variants: [] }));

        expect(itemUpdate).not.toHaveBeenCalled();
        expect(listVariants).not.toHaveBeenCalled();
        expect(withoutField.closedVariantIds).toBeUndefined();
        expect(emptyList.closedVariantIds).toBeUndefined();
    });

    it('участник без id не считается вариантом заявки и закрытие не запускает', async () => {
        const { useCase, itemUpdate } = await setup({
            dealVariants: TWO_VARIANTS,
        });

        await useCase.initSupply(
            dtoOf({
                variants: [
                    Object.assign(new DocumentVariantDto(), {
                        variantSmartId: null,
                    }),
                ],
            }),
        );

        expect(itemUpdate).not.toHaveBeenCalled();
    });

    it('варианты с итогом не переписываются: «Успех», «Отклонён» и «Не состоялся» остаются', async () => {
        const { useCase, itemUpdate } = await setup({
            dealVariants: [
                { smartId: 5001 },
                { smartId: 5002 },
                { smartId: 5003 },
                { smartId: 5004 },
                { smartId: 5005 },
            ],
            stageById: {
                5003: `DT${ENTITY_TYPE_ID}_3:SUCCESS`,
                5004: `DT${ENTITY_TYPE_ID}_3:REJECTED`,
                5005: `DT${ENTITY_TYPE_ID}_3:FAILED`,
            },
        });

        const result = await useCase.initSupply(
            dtoOf({ variants: [participant(5001)] }),
        );

        expect(stagesSet(itemUpdate)).toEqual({
            5001: 'SUPPLY',
            5002: 'FAILED',
        });
        expect(result.closedVariantIds).toEqual([5002]);
    });

    describe('прежний отказ у участников заявки', () => {
        const SERVICE_SMART_ID = 901;
        const REFUSED = {
            5001: `DT${ENTITY_TYPE_ID}_3:REJECTED`,
            5002: `DT${ENTITY_TYPE_ID}_3:FAILED`,
        };
        const BOTH = [participant(5001), participant(5002)];

        /** Слепок следующего периода, в котором записаны стадии вариантов. */
        const periodWith = (...stages: [number, string][]) => ({
            rows: JSON.stringify({
                schemaVersion: 2,
                documents: {
                    periodVariants: {
                        stages: stages.map(([variantSmartId, stage]) => ({
                            variantSmartId,
                            stage,
                        })),
                    },
                },
            }),
        });

        const renew = async (options: Parameters<typeof setup>[0]) => {
            const prepared = await setup({
                dealVariants: TWO_VARIANTS,
                stageById: REFUSED,
                ...options,
            });
            const result = await prepared.useCase.initSupply(
                dtoOf({
                    flow: InitSupplyFlow.RENEWAL,
                    serviceSmartId: SERVICE_SMART_ID,
                    variants: BOTH,
                }),
            );
            return { ...prepared, result };
        };

        it('следующий период держит варианты в работе: отказ снимается, оба в «Поставке»', async () => {
            const { findByServiceSmartId, itemUpdate } = await renew({
                periodSnapshot: periodWith(
                    [5001, 'cvar_draft'],
                    [5002, 'cvar_supply'],
                ),
            });

            expect(findByServiceSmartId).toHaveBeenCalledWith(
                'gsr.bitrix24.ru',
                SERVICE_SMART_ID,
            );
            expect(stagesSet(itemUpdate)).toEqual({
                5001: 'SUPPLY',
                5002: 'SUPPLY',
            });
        });

        it('период вернул один вариант: у второго отказ остаётся', async () => {
            const { itemUpdate } = await renew({
                periodSnapshot: periodWith([5001, 'cvar_draft']),
            });

            expect(stagesSet(itemUpdate)).toEqual({ 5001: 'SUPPLY' });
        });

        it.each([
            ['слепка у периода нет', null],
            [
                'слепок собирал прежний конструктор',
                { rows: JSON.stringify({ schemaVersion: 2, documents: {} }) },
            ],
            [
                'период сам их закрыл',
                periodWith([5001, 'cvar_rejected'], [5002, 'cvar_rejected']),
            ],
        ])(
            '%s: отказ остаётся, заявка создаётся',
            async (_label, periodSnapshot) => {
                const { itemUpdate, result } = await renew({ periodSnapshot });

                expect(itemUpdate).not.toHaveBeenCalled();
                expect(result.id_rpa).toBe(77);
            },
        );

        it('слепок периода не прочитался: отказ остаётся, вариант в работе идёт в «Поставку»', async () => {
            const { itemUpdate, result } = await renew({
                stageById: { 5001: REFUSED[5001] },
                periodSnapshotError: new Error('БД недоступна'),
            });

            expect(stagesSet(itemUpdate)).toEqual({ 5002: 'SUPPLY' });
            expect(result.id_rpa).toBe(77);
        });

        it('заявка без следующего периода: отказ остаётся, слепок периода не ищется', async () => {
            const { useCase, findByServiceSmartId, itemUpdate } = await setup({
                dealVariants: TWO_VARIANTS,
                stageById: REFUSED,
                periodSnapshot: periodWith([5001, 'cvar_draft']),
            });

            await useCase.initSupply(dtoOf({ variants: BOTH }));

            expect(findByServiceSmartId).not.toHaveBeenCalled();
            expect(itemUpdate).not.toHaveBeenCalled();
        });
    });

    it('сделка без вариантов в базе: участники в «Поставке», закрывать нечего', async () => {
        const { useCase, itemUpdate } = await setup({ dealVariants: [] });

        const result = await useCase.initSupply(
            dtoOf({ variants: [participant(5001)] }),
        );

        expect(stagesSet(itemUpdate)).toEqual({ 5001: 'SUPPLY' });
        expect(result.closedVariantIds).toBeUndefined();
    });

    it('заявка без сделки (dealId пуст) вариантов не закрывает', async () => {
        const { useCase, itemUpdate, listVariants } = await setup({
            dealVariants: TWO_VARIANTS,
        });

        await useCase.initSupply(
            dtoOf({ dealId: null, variants: [participant(5001)] }),
        );

        expect(listVariants).not.toHaveBeenCalled();
        expect(stagesSet(itemUpdate)).toEqual({ 5001: 'SUPPLY' });
    });

    it('сбой чтения вариантов сделки заявку не роняет', async () => {
        const { useCase, rpaAdd, addTimelineComment } = await setup({
            dealVariants: TWO_VARIANTS,
            listVariantsError: new Error('БД недоступна'),
        });

        const result = await useCase.initSupply(
            dtoOf({ variants: [participant(5001)] }),
        );

        expect(rpaAdd).toHaveBeenCalledTimes(1);
        expect(result.id_rpa).toBe(77);
        expect(result.closedVariantIds).toBeUndefined();
        expect(addTimelineComment).toHaveBeenCalledTimes(1);
    });

    it('Битрикс отказал на одном варианте — заявка цела, остальные закрываются', async () => {
        const { useCase, itemUpdate, addTimelineComment } = await setup({
            dealVariants: [
                { smartId: 5001 },
                { smartId: 5002 },
                { smartId: 5003 },
            ],
            failItemUpdateFor: 5002,
        });

        const result = await useCase.initSupply(
            dtoOf({ variants: [participant(5001)] }),
        );

        expect(itemUpdate).toHaveBeenCalledTimes(3);
        expect(result.id_rpa).toBe(77);
        // 5002 не закрылся, 5003 закрылся
        expect(result.closedVariantIds).toEqual([5003]);
        expect(addTimelineComment).toHaveBeenCalledTimes(1);
    });
});

/**
 * Событие «поставка» в поток продаж event-sales: одно на запуск поставки,
 * только по `salesFlow` из запроса.
 */
describe('InitSupplyUseCase: событие в поток продаж', () => {
    const totalRowOf = (sum: number) =>
        ({
            name: 'Итого',
            price: { sum, current: sum / 12, quantity: 12 },
        }) as unknown as InitSupplyDto['total'][number];

    const supplyOf = (name: string) =>
        ({ name }) as unknown as InitSupplyDto['supply'];

    const salesDto = (over: Partial<InitSupplyDto> = {}): InitSupplyDto =>
        dtoOf({
            salesFlow: true,
            total: [totalRowOf(36000)],
            supply: supplyOf('Интернет 5 ОД'),
            ...over,
        });

    it('salesFlow: true — одно событие supply после создания заявки', async () => {
        const { useCase, dispatch, rpaAdd } = await setup();

        await useCase.initSupply(salesDto());

        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch.mock.calls[0][0]).toBe('event-sales-document-flow');
        expect(dispatch.mock.calls[0][1]).toBe('event-sales-document-flow');
        expect(rpaAdd.mock.invocationCallOrder[0]).toBeLessThan(
            dispatch.mock.invocationCallOrder[0],
        );
        const event = eventOfCall(dispatch);
        expect(event).toMatchObject({
            domain: 'gsr.bitrix24.ru',
            userId: 12,
            companyId: 32442,
            dealId: 35018,
            kinds: ['supply'],
            sum: 36000,
            summary: 'Поставка: Итого, Интернет 5 ОД, 36 000 ₽',
        });
        expect(dispatch.mock.calls[0][3]).toBe(
            `sales-document:${event.eventId}`,
        );
    });

    it('без salesFlow событие не ставится', async () => {
        const { useCase, dispatch } = await setup();

        await useCase.initSupply(dtoOf());
        await useCase.initSupply(dtoOf({ salesFlow: false }));

        expect(dispatch).not.toHaveBeenCalled();
    });

    it('несколько участников: событие одно, сумма по всем', async () => {
        const { useCase, dispatch } = await setup();
        const variant = (title: string, sum: number): DocumentVariantDto =>
            Object.assign(new DocumentVariantDto(), {
                variantSmartId: null,
                title,
                supply: supplyOf('Интернет 3 ОД'),
                total: totalRowOf(sum),
                rows: [],
                sets: { general: [], alternative: [] },
            });

        await useCase.initSupply(
            salesDto({
                variants: [variant('Юрист', 12000), variant('Бухгалтер', 6000)],
            }),
        );

        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(eventOfCall(dispatch).sum).toBe(18000);
        expect(eventOfCall(dispatch).summary).toBe(
            'Поставка: Юрист, Интернет 3 ОД; Бухгалтер, Интернет 3 ОД, 18 000 ₽',
        );
    });

    it('обновление заявки (rpa_id задан): событие тоже одно', async () => {
        const { useCase, dispatch } = await setup();

        await useCase.initSupply(salesDto({ rpa_id: 55 }));

        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('сделки нет: события нет, заявка создаётся', async () => {
        const { useCase, dispatch, rpaAdd } = await setup();

        const result = await useCase.initSupply(salesDto({ dealId: null }));

        expect(rpaAdd).toHaveBeenCalledTimes(1);
        expect(result.id_rpa).toBe(77);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('сбой постановки заявку не роняет', async () => {
        const { useCase } = await setup({
            dispatch: failingDispatch('Redis недоступен'),
        });

        const result = await useCase.initSupply(salesDto());

        expect(result.id_rpa).toBe(77);
    });

    it('поставка по закрытой сделке: новой сделки нет, событие — по той же сделке', async () => {
        // Решение владельца 09.12.2026: из закрытой сделки поставка не
        // создаёт новую. Заявка стадию сделки не читает и сделок не создаёт:
        // у фейкового Битрикса есть только deal.update — вызов deal.add или
        // deal.set уронил бы заявку.
        const { useCase, dispatch, dealUpdate } = await setup({
            dealFileFields: { UF_CONTRACT: { fileData: ['д.docx', 'AA=='] } },
        });

        await useCase.initSupply(salesDto());

        expect(dealUpdate).toHaveBeenCalledTimes(1);
        expect(dealUpdate).toHaveBeenCalledWith(35018, expect.anything());
        expect(eventOfCall(dispatch).dealId).toBe(35018);
    });
});

/**
 * Контакты клиента: форма ∪ сделка ∪ компания. Шаг идёт до записи заявки,
 * полный список уходит в getRpaFields, сбой шага заявку не роняет.
 */
describe('InitSupplyUseCase: контакты клиента', () => {
    it('шаг контактов идёт до сборки полей RPA и до создания заявки', async () => {
        const { useCase, syncContacts, getRpaFields, rpaAdd } = await setup({
            contacts: { contactIds: [11, 12, 13], linked: [], warnings: [] },
        });
        const dto = dtoOf();

        await useCase.initSupply(dto);

        expect(syncContacts).toHaveBeenCalledTimes(1);
        expect(syncContacts.mock.calls[0][0]).toBe(dto);
        expect(syncContacts.mock.invocationCallOrder[0]).toBeLessThan(
            getRpaFields.mock.invocationCallOrder[0],
        );
        expect(getRpaFields.mock.invocationCallOrder[0]).toBeLessThan(
            rpaAdd.mock.invocationCallOrder[0],
        );
    });

    it('полный список контактов передан в поля RPA четвёртым аргументом', async () => {
        const { useCase, getRpaFields } = await setup({
            contacts: { contactIds: [11, 12, 13], linked: [], warnings: [] },
        });

        await useCase.initSupply(dtoOf());

        expect(getRpaFields.mock.calls[0][3]).toEqual([11, 12, 13]);
    });

    it('привязанные контакты и предупреждение приходят в ответе', async () => {
        const { useCase } = await setup({
            contacts: {
                contactIds: [11, 12],
                linked: [12],
                warnings: ['Первое', 'Второе'],
            },
        });

        const result = await useCase.initSupply(dtoOf());

        expect(result.contactsLinked).toEqual([12]);
        expect(result.contactsWarning).toBe('Первое; Второе');
    });

    it('без привязок и сбоев полей контактов в ответе нет, заявка создана', async () => {
        const { useCase } = await setup();

        const result = await useCase.initSupply(dtoOf());

        expect(result.id_rpa).toBe(77);
        expect(result).not.toHaveProperty('contactsLinked');
        expect(result).not.toHaveProperty('contactsWarning');
    });
});
