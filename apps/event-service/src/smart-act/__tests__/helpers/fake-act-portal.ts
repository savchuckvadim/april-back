import { RedisService } from '@/core/redis/redis.service';
import { IBXDeal, IBXProductRowRow } from '@/modules/bitrix';
import { PBXService } from '@/modules/pbx';
import { PbxSmartItemFieldsService } from '@lib/portal-lib/pbx/smart-item-fields';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { servicePortal } from '../../../service-deals/__tests__/helpers/service-funnel.fixture';
import { SmartActProcessor } from '../../queue/smart-act.processor';
import { OrkDealsService } from '../../services/ork-deals.service';
import { DealPerodDataService } from '../../services/ork-deals/deal-perod-data.service';
import { ActSmartResolver } from '../../services/smart/act-smart.resolver';
import { CategorySmartActService } from '../../services/smart/category-smart-act.service';
import { SmartActItemsService } from '../../services/smart/smart-act-items.service';
import { ActNProductHandlerUseCase } from '../../usecases/act-n-product-handler.use-case';
import { OrkActsReconcilePlanUseCase } from '../../usecases/ork-acts-reconcile-plan.use-case';
import { OrkActsUpdateUseCase } from '../../usecases/ork-acts-update.use-case';

type Row = Record<string, unknown>;

const STAGE = 'DT1052_9';
const STAGES = [
    { STATUS_ID: `${STAGE}:NEW`, SORT: 10, SYSTEM: 'Y', CATEGORY_ID: 9 },
    {
        STATUS_ID: `${STAGE}:PREPARATION`,
        SORT: 20,
        SYSTEM: 'N',
        CATEGORY_ID: 9,
    },
    { STATUS_ID: `${STAGE}:CLIENT`, SORT: 30, SYSTEM: 'N', CATEGORY_ID: 9 },
    { STATUS_ID: `${STAGE}:SUCCESS`, SORT: 40, SEMANTICS: 'S', CATEGORY_ID: 9 },
];

/** Поле акта в ответе `crm.item.fields`: номер смарта — 57, на gsr он 13. */
const uf = (name: string) => ({
    upperName: `UF_CRM_57_${name}`,
    type: 'date',
    title: name,
});

/** Портал с актами в памяти. Всё, кроме Битрикса и Redis, — настоящее. */
export class FakeActPortal {
    deals: IBXDeal[] = [];
    /** Товарные строки сделок и актов: владелец → строки. */
    readonly rows = new Map<string, IBXProductRowRow[]>();
    readonly items: Row[] = [];
    fields: Record<string, unknown> = {
        title: { type: 'string', title: 'Название' },
        ufCrm57PeriodFrom: uf('PERIOD_FROM'),
        ufCrm57PeriodTo: uf('PERIOD_TO'),
        ufCrm57ProductCount: uf('PRODUCT_COUNT'),
    };
    /** Порталы, к которым обращались. */
    readonly domains = new Set<string>();
    /** Записи в Битрикс по порядку. */
    readonly writes: string[] = [];
    readonly tasks: Row[] = [];

    constructor(private readonly portal: PortalModel = servicePortal()) {}

    private write<T>(name: string, answer: T): Promise<T> {
        this.writes.push(name);
        return Promise.resolve(answer);
    }

    private readonly bitrix = {
        deal: {
            all: (filter: Row) =>
                Promise.resolve(
                    this.deals.filter(
                        deal =>
                            (filter.CLOSED === undefined) ===
                                (deal.CLOSED === 'Y') &&
                            (!filter.ID || filter.ID === Number(deal.ID)),
                    ),
                ),
            update: () => this.write('deal.update', {}),
        },
        timeline: {
            addTimelineComment: () => this.write('timeline.comment', {}),
        },
        productRow: {
            list: (filter: Row) =>
                Promise.resolve({
                    result: {
                        productRows:
                            this.rows.get(
                                `${String(filter['=ownerType'])}:${String(filter['=ownerId'])}`,
                            ) ?? [],
                    },
                }),
            set: (data: {
                ownerType: string;
                ownerId: number;
                productRows: IBXProductRowRow[];
            }) => {
                this.rows.set(
                    `${data.ownerType}:${data.ownerId}`,
                    data.productRows,
                );
                return this.write('productRow.set', {});
            },
        },
        item: {
            fields: () => Promise.resolve({ result: { fields: this.fields } }),
            listAll: (_type: string, { parentId2 }: Row) =>
                Promise.resolve(
                    this.items.filter(item => item.parentId2 === parentId2),
                ),
            add: (_type: string, data: Row) => {
                const id = 900 + this.items.length;
                this.items.push({ ...data, id });
                return this.write('item.add', { result: { item: { id } } });
            },
            update: () => this.write('item.update', {}),
            delete: () => this.write('item.delete', {}),
        },
        category: {
            getList: () =>
                Promise.resolve({ result: { categories: [{ id: 9 }] } }),
        },
        status: { getList: () => Promise.resolve({ result: STAGES }) },
        batch: {
            task: { add: (_cmd: string, task: Row) => this.tasks.push(task) },
        },
        api: { callBatchWithConcurrency: () => this.write('tasks', []) },
    };

    processor(): SmartActProcessor {
        const pbx = {
            init: (domain: string) => {
                this.domains.add(domain);
                return Promise.resolve({
                    bitrix: this.bitrix,
                    PortalModel: this.portal,
                });
            },
        } as unknown as PBXService;
        const stages = new CategorySmartActService(pbx, {
            getClient: () => ({
                get: () => Promise.resolve(null),
                set: () => Promise.resolve('OK'),
            }),
        } as unknown as RedisService);
        const smart = new ActSmartResolver(new PbxSmartItemFieldsService(pbx));
        const plans = new OrkActsReconcilePlanUseCase(
            new OrkActsUpdateUseCase(
                pbx,
                new OrkDealsService(new DealPerodDataService()),
                smart,
                new SmartActItemsService(stages),
            ),
        );
        return new SmartActProcessor(
            new ActNProductHandlerUseCase(pbx, plans, smart, stages),
        );
    }
}
