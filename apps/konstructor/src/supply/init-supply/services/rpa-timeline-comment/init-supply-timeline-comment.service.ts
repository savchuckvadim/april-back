import { InitSupplyDto } from '../../dto/init-supply.dto';
import { Injectable } from '@nestjs/common';
import { ErPacketCatalogService } from '@app/konstructor/document-generate/infoblocks/er-packet-catalog.service';
import type { ErCatalogPacket } from '@app/konstructor/document-generate/lib/specification-er.util';
import { supplySetsOf, type SupplySet } from '../../lib/supply-set';
import {
    MAIN_ENTRY_KEY,
    splitTimelineEntry,
    type SupplyTimelineEntry,
} from '../../lib/supply-timeline-entry';
import { ArmCommentService } from './arm-comment.service';
import { ProviderCommentService } from './provider-comment.service';
import { RqCommentService } from './rq-comment.service';
import { ComplectCommentService } from './complect-comment.service';
import { GoodsCommentService } from './goods-comment.service';
import { InfoblockConsaltingService } from './infoblock/infoblock-consalting.service';
import { InfoblocksCommentService } from './infoblocks-comment.service';
import { ContractCommentService } from './contract-comment.service';
import { TotalSumCommentService } from './total-comment.service';
import { RpaCommentHelper } from './lib/rpa-comment-helper.service';

/**
 * Записи о составе для ленты заявки. Комплектов с наполнением может быть
 * много, и одна запись всё не вместит, поэтому у каждого комплекта своя:
 *
 * - один набор с одним комплектом: одна запись, как и раньше;
 * - набор из нескольких комплектов: общая запись и по записи на комплект;
 * - несколько вариантов в одной продаже: общая запись со списком вариантов и
 *   суммой, запись на вариант и по записи на каждый его комплект.
 */
@Injectable()
export class InitSupplyTimelineCommentService {
    constructor(
        private readonly armCommentService: ArmCommentService,
        private readonly providerCommentService: ProviderCommentService,
        private readonly rqCommentService: RqCommentService,
        private readonly infoblockConsaltingService: InfoblockConsaltingService,
        private readonly complectCommentService: ComplectCommentService,
        private readonly goodsCommentService: GoodsCommentService,
        private readonly infoblocksCommentService: InfoblocksCommentService,
        private readonly contractCommentService: ContractCommentService,
        private readonly totalSumCommentService: TotalSumCommentService,
        private readonly erPacketCatalog: ErPacketCatalogService,
    ) {}

    /**
     * Записи в порядке чтения: общая первой, за ней варианты и комплекты.
     * Лента показывает новые записи сверху, поэтому пишут их с последней.
     */
    public async getTimelineEntries(
        dto: InitSupplyDto,
        flowTitle: string,
    ): Promise<SupplyTimelineEntry[]> {
        // каталог один на все записи: состав пакетов ЭР в заявке не приходит
        const erCatalog = await this.erPacketCatalog.getPackets();
        const deal = await this.dealSections(dto);
        const sets = supplySetsOf(dto);
        const entries =
            sets.length > 1
                ? [
                      this.saleEntry(flowTitle, deal, sets, dto),
                      ...sets.flatMap(set =>
                          this.setEntries(
                              set,
                              set.key,
                              `${flowTitle}: ${set.title}`,
                              '',
                              erCatalog,
                          ),
                      ),
                  ]
                : this.setEntries(
                      sets[0],
                      MAIN_ENTRY_KEY,
                      flowTitle,
                      deal,
                      erCatalog,
                  );
        return entries.flatMap(entry => splitTimelineEntry(entry));
    }

    /** Общая запись нескольких вариантов: клиент, список вариантов и сумма. */
    private saleEntry(
        title: string,
        deal: string,
        sets: readonly SupplySet[],
        dto: InitSupplyDto,
    ): SupplyTimelineEntry {
        return this.entry(MAIN_ENTRY_KEY, title, [
            deal,
            this.goodsCommentService.getSetsComment(sets, dto.compositionMode),
            this.totalSumCommentService.getSaleSumComment(
                sets.map(set => set.dto),
            ),
        ]);
    }

    /** Запись набора и, когда комплектов несколько, по записи на каждый. */
    private setEntries(
        set: SupplySet,
        key: string,
        title: string,
        deal: string,
        erCatalog: readonly ErCatalogPacket[],
    ): SupplyTimelineEntry[] {
        const count = set.complects.length;
        return [
            this.entry(key, title, [
                deal,
                this.complectCommentService.getComplectComment(set.dto),
                this.goodsCommentService.getGoodsComment(set.goods),
                count ? '' : this.contentSections(set.dto, erCatalog),
                set.isLtCommon
                    ? this.infoblocksCommentService.getLtComment(set.dto)
                    : '',
                this.contractCommentService.getContractComment(set.dto),
                this.totalSumCommentService.getTotalSumComment(set.dto),
            ]),
            ...set.complects.map((complect, index) =>
                this.entry(
                    `${set.key}-c${index + 1}`,
                    `${title}. Комплект: ${complect.title}`,
                    [
                        this.complectCommentService.getComplectComment({
                            ...complect.dto,
                            region: { ...complect.dto.region, title: '' },
                        }),
                        this.contentSections(
                            complect.dto,
                            erCatalog,
                            complect.ltServices,
                        ),
                    ],
                ),
            ),
        ];
    }

    private entry(
        key: string,
        title: string,
        sections: readonly string[],
    ): SupplyTimelineEntry {
        return {
            key,
            title,
            description: RpaCommentHelper.toTimelineText(sections.join('\n')),
        };
    }

    /** Общее для всей сделки: АРМ, поставщик, покупатель. */
    private async dealSections(dto: InitSupplyDto): Promise<string> {
        return [
            this.armCommentService.getArmString(
                dto.clientArmId,
                dto.complectArmIds,
            ),
            await this.providerCommentService.getProviderComment(dto),
            this.rqCommentService.getRqComment(dto),
        ].join('\n');
    }

    /** Наполнение: ПК/ГЛ, инфоблоки, другие сервисы и Legal Tech. */
    private contentSections(
        dto: InitSupplyDto,
        erCatalog: readonly ErCatalogPacket[],
        ltServices: readonly string[] = [],
    ): string {
        return [
            this.infoblockConsaltingService.getInfoblockConsaltingComment(
                dto.contractSpecificationState,
            ),
            this.infoblocksCommentService.getInfoblocksComment(
                dto,
                erCatalog,
                ltServices,
            ),
        ].join('\n');
    }
}
