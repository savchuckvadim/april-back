import { ComplectVariantLifecycleService } from '../../../modules/complect-variant-lifecycle';
import type { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import type { SalesDocumentFlowService } from '../../../modules/sales-document-flow/services/sales-document-flow.service';
import * as variantsClosing from '../../init-deal/services/close-source-variants';
import { CopyComplectVariantsService } from '../../init-deal/services/copy-complect-variants.service';
import type { InitSupplyContactsService } from '../../init-supply/services/contacts/init-supply-contacts.service';
import type { InitSupplyDiskService } from '../../init-supply/services/disk/init-supply-disk.service';
import { InitSupplyDealFileFieldsService } from '../../init-supply/services/file/init-supply-deal-file-fields.service';
import type { InitSupplyTimelineCommentService } from '../../init-supply/services/rpa-timeline-comment/init-supply-timeline-comment.service';
import type { DirectServiceDealDto } from '../dto/direct-service-deal.dto';
import { HandoverCommentsService } from '../services/handover-comments.service';
import type { ServiceDealFilesService } from '../services/service-deal-files.service';
import { ServiceDealTransferService } from '../services/service-deal-transfer.service';
import {
    COMPANY_ID,
    fieldsWithout,
    makeBitrix,
    makeContext,
    makeDto,
    makePortalModel,
    OPERATION_ID,
    SERVICE_DEAL_ID,
    SOURCE_DEAL_ID,
} from './handover.fixtures';

const CREATED = {
    dealId: SERVICE_DEAL_ID,
    action: 'created',
    isNew: true,
} as const;
const UPDATED = {
    dealId: SERVICE_DEAL_ID,
    action: 'updated',
    isNew: false,
} as const;

const MOVED = {
    found: 2,
    selected: 1,
    copied: 1,
    movedSourceIds: [5001],
    notMovedSourceIds: [5002],
};

const setup = () => {
    const fake = makeBitrix();
    const innerDeal = {
        copySnapshot: jest
            .fn()
            .mockResolvedValue({ copied: true, reason: null, deal: null }),
    };
    const contacts = {
        sync: jest
            .fn()
            .mockResolvedValue({ contactIds: [], linked: [], warnings: [] }),
    };
    const files = { upload: jest.fn().mockResolvedValue(undefined) };
    const disk = {
        save: jest.fn().mockResolvedValue({
            folderUrl: 'https://gsr.bitrix24.ru/docs/f',
            fileNames: ['Отчёт.docx'],
        }),
    };
    const pages = {
        getTimelineEntries: jest
            .fn()
            .mockResolvedValue([
                { title: 'Поставка: Юрист', description: '[b]Клиент[/b]' },
            ]),
    };
    const salesFlow = { publish: jest.fn().mockResolvedValue(true) };
    const copy = jest
        .spyOn(CopyComplectVariantsService.prototype, 'copy')
        .mockResolvedValue(MOVED);
    const close = jest
        .spyOn(variantsClosing, 'closeSourceVariants')
        .mockResolvedValue(undefined);

    const service = new ServiceDealTransferService(
        innerDeal as unknown as InnerDealService,
        contacts as unknown as InitSupplyContactsService,
        files as unknown as ServiceDealFilesService,
        new InitSupplyDealFileFieldsService(),
        new HandoverCommentsService(
            disk as unknown as InitSupplyDiskService,
            pages as unknown as InitSupplyTimelineCommentService,
        ),
        salesFlow as unknown as SalesDocumentFlowService,
    );
    return {
        ...fake,
        innerDeal,
        contacts,
        files,
        disk,
        pages,
        salesFlow,
        copy,
        close,
        service,
    };
};

const withVariants = (over: Partial<DirectServiceDealDto> = {}) =>
    makeDto({
        variants: [
            { variantSmartId: 5001 },
        ] as unknown as DirectServiceDealDto['variants'],
        ...over,
    });

/** Комментарии одной сделки, в порядке записи. */
const commentsOf = (
    timeline: ReturnType<typeof makeBitrix>['timeline'],
    dealId: number,
): string[] =>
    timeline.addTimelineComment.mock.calls
        .map(call => (call as [{ ENTITY_ID: number; COMMENT: string }])[0])
        .filter(comment => comment.ENTITY_ID === dealId)
        .map(comment => comment.COMMENT);

describe('ServiceDealTransferService', () => {
    afterEach(() => jest.restoreAllMocks());

    it('проданные варианты едут, остальные закрываются', async () => {
        const { bitrix, close, copy, service } = setup();
        const context = makeContext({ bitrix, dto: withVariants() });

        expect(await service.run(context, CREATED)).toBe(1);

        expect(copy).toHaveBeenCalledWith(
            context.dto.domain,
            SOURCE_DEAL_ID,
            SERVICE_DEAL_ID,
            77,
            { participantIds: [5001], replaceExisting: false },
        );
        expect(close).toHaveBeenCalledWith(
            context.dto.domain,
            bitrix,
            context.portalModel,
            MOVED,
        );
    });

    it('участники получают стадию «Поставка» до переноса: копия приезжает с ней', async () => {
        const { bitrix, copy, service } = setup();
        const stage = jest
            .spyOn(
                ComplectVariantLifecycleService.prototype,
                'markStageForward',
            )
            .mockResolvedValue({ requested: 1, moved: 1, skipped: 0 });
        const context = makeContext({ bitrix, dto: withVariants() });

        await service.run(context, CREATED);

        expect(stage).toHaveBeenCalledWith(
            context.dto.domain,
            [5001],
            'cvar_supply',
        );
        expect(stage.mock.invocationCallOrder[0]).toBeLessThan(
            copy.mock.invocationCallOrder[0] ?? 0,
        );
    });

    it('слепок сборки копируется раньше вариантов', async () => {
        const { bitrix, copy, innerDeal, service } = setup();

        await service.run(makeContext({ bitrix }), CREATED);

        expect(innerDeal.copySnapshot).toHaveBeenCalledWith(
            expect.objectContaining({
                targetDealId: SERVICE_DEAL_ID,
                department: 'service',
                force: true,
            }),
        );
        expect(innerDeal.copySnapshot.mock.invocationCallOrder[0]).toBeLessThan(
            copy.mock.invocationCallOrder[0] ?? 0,
        );
    });

    it('компания и контакты переходят менеджеру ОС, рег. лист пишется в компанию', async () => {
        const { bitrix, company, contact, service } = setup();

        await service.run(makeContext({ bitrix }), CREATED);

        expect(company.update).toHaveBeenCalledWith(COMPANY_ID, {
            ASSIGNED_BY_ID: '77',
            UF_CRM_USER_CARDNUM: '61-000-002',
        });
        expect(contact.update.mock.calls).toEqual([
            [11, { ASSIGNED_BY_ID: 77 }],
            [12, { ASSIGNED_BY_ID: 77 }],
        ]);
    });

    it('рег. лист не введён: в компании остаётся прежний', async () => {
        const { bitrix, company, service } = setup();

        await service.run(
            makeContext({ bitrix, registrationList: '' }),
            CREATED,
        );

        expect(company.update).toHaveBeenCalledWith(COMPANY_ID, {
            ASSIGNED_BY_ID: '77',
        });
    });

    it('id комплектов и приложенные файлы остаются и в сделке продажи', async () => {
        const { bitrix, deal, service } = setup();

        await service.run(
            makeContext({
                bitrix,
                dto: makeDto({
                    files: [
                        {
                            code: 'current_contract',
                            filename: 'Договор.pdf',
                            base64: 'RA==',
                        },
                    ] as DirectServiceDealDto['files'],
                }),
            }),
            CREATED,
        );

        expect(deal.update).toHaveBeenCalledWith(SOURCE_DEAL_ID, {
            UF_CRM_CURRENT_CONTRACT: { fileData: ['Договор.pdf', 'RA=='] },
            UF_CRM_RPA_ARM_COMPLECT_ID: ['7001', '7002'],
        });
    });

    it('поля id комплектов на портале нет: менеджер видит замечание', async () => {
        const { bitrix, deal, service } = setup();
        const context = makeContext({
            bitrix,
            portalModel: makePortalModel({
                fields: fieldsWithout('rpa_arm_complect_id'),
            }),
        });

        await service.run(context, CREATED);

        expect(deal.update).not.toHaveBeenCalled();
        expect(context.steps.warnings).toEqual([
            expect.stringContaining('нет поля сделки «ID комплекта в АРМ»'),
        ]);
    });

    it('в ленте сервисной сделки страница состава и ссылка на продажу', async () => {
        const { bitrix, disk, pages, service, timeline } = setup();

        await service.run(makeContext({ bitrix }), CREATED);

        const comments = commentsOf(timeline, SERVICE_DEAL_ID);
        expect(comments).toHaveLength(2);
        expect(comments[0]).toBe('<b>Поставка: Юрист</b>\n<b>Клиент</b>');
        expect(comments[1]).toContain('/crm/deal/details/100/');
        expect(comments[1]).toContain('АРМ id комплектов: 7001, 7002');
        // рег. лист и id стоят в записи о передаче, на страницах их нет
        expect(pages.getTimelineEntries).toHaveBeenCalledWith(
            expect.objectContaining({ clientArmId: '', complectArmIds: [] }),
            'Поставка',
        );
        expect(disk.save).toHaveBeenCalledWith(
            expect.objectContaining({ subfolder: 'Поставка в сделку 200' }),
        );
    });

    it('в ленте сделки продажи ссылка на сервисную; автор и без автоповтора', async () => {
        const { bitrix, service, timeline } = setup();

        await service.run(makeContext({ bitrix }), CREATED);

        const comments = commentsOf(timeline, SOURCE_DEAL_ID);
        expect(comments).toHaveLength(1);
        expect(comments[0]).toContain('Клиент передан в отдел сервиса');
        expect(comments[0]).toContain('/crm/deal/details/200/');
        expect(timeline.addTimelineComment).toHaveBeenCalledWith(
            expect.objectContaining({ AUTHOR_ID: '447' }),
            { retries: 0 },
        );
    });

    it('событие потока продаж идёт по исходной сделке с номером операции', async () => {
        const { bitrix, salesFlow, service } = setup();

        await service.run(
            makeContext({ bitrix, dto: makeDto({ salesFlow: true }) }),
            CREATED,
        );

        expect(salesFlow.publish).toHaveBeenCalledTimes(1);
        expect(salesFlow.publish).toHaveBeenCalledWith(
            expect.objectContaining({
                salesFlow: true,
                dealId: SOURCE_DEAL_ID,
                companyId: COMPANY_ID,
                kinds: ['supply'],
                eventId: OPERATION_ID,
            }),
        );
    });

    it('упал любой шаг: остальные выполнены, причины в замечаниях', async () => {
        const {
            bitrix,
            call,
            company,
            copy,
            files,
            innerDeal,
            salesFlow,
            service,
            timeline,
        } = setup();
        call.mockRejectedValue(new Error('товары'));
        company.update.mockRejectedValue(new Error('права'));
        innerDeal.copySnapshot.mockRejectedValue(new Error('база'));
        copy.mockRejectedValue(new Error('смарт'));
        timeline.addTimelineComment.mockRejectedValue(new Error('лента'));
        const context = makeContext({ bitrix });

        expect(await service.run(context, CREATED)).toBe(0);

        expect(context.steps.warnings.sort()).toEqual([
            'Варианты комплекта не перенесены в сервисную сделку: смарт',
            'Компания и контакты не полностью переданы менеджеру ОС: права',
            'Описание поставки не добавлено в ленту сервисной сделки: лента',
            'Сборка конструктора не скопирована в сервисную сделку: база',
            'Ссылка на сервисную сделку не добавлена в ленту исходной сделки: лента',
            'Товары не скопированы в сервисную сделку: товары',
        ]);
        expect(files.upload).toHaveBeenCalled();
        expect(salesFlow.publish).toHaveBeenCalled();
    });

    it('у продажи нет сохранённой сборки: замечание', async () => {
        const { bitrix, innerDeal, service } = setup();
        innerDeal.copySnapshot.mockResolvedValue({
            copied: false,
            reason: 'source_not_found',
            deal: null,
        });
        const context = makeContext({ bitrix });

        await service.run(context, CREATED);

        expect(context.steps.warnings).toEqual([
            expect.stringContaining('нет сохранённой сборки'),
        ]);
    });

    describe('обновление сервисной сделки', () => {
        it('новые наборы встают на место прежних, контакты дополняются', async () => {
            const { bitrix, contacts, copy, service } = setup();
            contacts.sync.mockResolvedValue({
                contactIds: [],
                linked: [],
                warnings: ['контакт 12 не привязан'],
            });
            const context = makeContext({ bitrix, dto: withVariants() });

            await service.run(context, UPDATED);

            expect(copy).toHaveBeenCalledWith(
                context.dto.domain,
                SOURCE_DEAL_ID,
                SERVICE_DEAL_ID,
                77,
                { participantIds: [5001], replaceExisting: true },
            );
            expect(contacts.sync).toHaveBeenCalledWith(
                expect.objectContaining({ dealId: SERVICE_DEAL_ID }),
                bitrix,
            );
            expect(context.steps.warnings).toEqual([
                'Контакты: контакт 12 не привязан',
            ]);
        });

        it('передачу продолжают после обрыва: начатый перенос заменяется, без двойного состава', async () => {
            const { bitrix, contacts, copy, service } = setup();

            await service.run(makeContext({ bitrix }), {
                ...CREATED,
                isNew: false,
            });

            expect(copy).toHaveBeenCalledWith(
                expect.any(String),
                SOURCE_DEAL_ID,
                SERVICE_DEAL_ID,
                77,
                expect.objectContaining({ replaceExisting: true }),
            );
            expect(contacts.sync).not.toHaveBeenCalled();
        });

        it('у новой сделки контакты уже записаны: второй раз не читаются', async () => {
            const { bitrix, contacts, service } = setup();

            await service.run(makeContext({ bitrix }), CREATED);

            expect(contacts.sync).not.toHaveBeenCalled();
        });
    });
});
