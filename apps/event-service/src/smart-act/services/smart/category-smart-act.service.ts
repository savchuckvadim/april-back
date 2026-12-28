import { RedisService } from '@/core/redis/redis.service';
import {
    BitrixService,
    IBXCategory,
    IBXItem,
    IBXStatus,
} from '@/modules/bitrix';
import { PBXService } from '@/modules/pbx';
import { IPSmart } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { Injectable } from '@nestjs/common';

export interface ICategorySmartActData {
    category: IBXCategory | null;
    stages: IBXStatus[];
}
export interface IGetStageData {
    stage: IBXStatus | null;
    category: IBXCategory | null;
}
@Injectable()
export class CategorySmartActService {
    private readonly cachePrefix = 'smart-act:category-smart-act';
    private readonly cacheTtlSeconds = 60 * 30;

    constructor(
        private readonly pbx: PBXService,
        private readonly redis: RedisService,
    ) {}
    public isNewStage(item: IBXItem): boolean {
        return item.stageId?.includes('NEW') || false;
    }
    public isSuccessStage(item: IBXItem): boolean {
        return item.stageId?.includes('SUCCESS') || false;
    }
    public isFailStage(item: IBXItem): boolean {
        return item.stageId?.includes('FAIL') || false;
    }
    /** «Выписан» (CLIENT) — стадия «в работе» для текущего месяца договора. */
    public isInWorkStage(item: IBXItem): boolean {
        return item.stageId?.includes('CLIENT') || false;
    }
    public async getSmartStageDataForCreate(
        domain: string,
        targetSmart: IPSmart,
    ): Promise<{
        new: IGetStageData;
        planned: IGetStageData;
        inwork: IGetStageData;
        success: IGetStageData;
    }> {
        return {
            new: await this.getNewStageData(domain, targetSmart),
            planned: await this.getPlannedStageData(domain, targetSmart),
            inwork: await this.getInWorkStageData(domain, targetSmart),
            success: await this.getSuccessStageData(domain, targetSmart),
        };
    }

    private async getNewStageData(
        domain: string,
        targetSmart: IPSmart,
    ): Promise<IGetStageData> {
        const stages = await this.getCategorySmartAct(domain, targetSmart);
        if (!stages.category) {
            return {
                stage: null,
                category: null,
            };
        }
        const newStage =
            stages.stages.find(
                stage =>
                    stage.SYSTEM === 'Y' || stage.STATUS_ID?.includes('NEW'),
            ) || null;
        if (!newStage) {
            return {
                stage: null,
                category: null,
            };
        }
        return {
            stage: newStage || null,
            category: stages.category || null,
        };
    }

    /** «Запланирован» (PREPARATION) — стадия для будущих месяцев договора. */
    private async getPlannedStageData(
        domain: string,
        targetSmart: IPSmart,
    ): Promise<IGetStageData> {
        const stages = await this.getCategorySmartAct(domain, targetSmart);
        if (!stages.category) {
            return {
                stage: null,
                category: null,
            };
        }
        const plannedStage =
            stages.stages.find(
                stage =>
                    stage.STATUS_ID?.includes('PREPARATION') ||
                    stage.SYSTEM === 'N',
            ) || null;
        if (!plannedStage) {
            return {
                stage: null,
                category: null,
            };
        }
        return {
            stage: plannedStage || null,
            category: stages.category || null,
        };
    }

    /** «Выписан» (CLIENT) — стадия «в работе» для текущего незавершённого месяца. */
    private async getInWorkStageData(
        domain: string,
        targetSmart: IPSmart,
    ): Promise<IGetStageData> {
        const stages = await this.getCategorySmartAct(domain, targetSmart);
        if (!stages.category) {
            return {
                stage: null,
                category: null,
            };
        }
        const inWorkStage =
            stages.stages.find(stage => stage.STATUS_ID?.includes('CLIENT')) ||
            null;
        if (!inWorkStage) {
            return {
                stage: null,
                category: null,
            };
        }
        return {
            stage: inWorkStage || null,
            category: stages.category || null,
        };
    }

    private async getSuccessStageData(
        domain: string,
        targetSmart: IPSmart,
    ): Promise<IGetStageData> {
        const stages = await this.getCategorySmartAct(domain, targetSmart);
        if (!stages.category) {
            return {
                stage: null,
                category: null,
            };
        }
        const successStage =
            stages.stages.find(
                stage =>
                    stage.SEMANTICS === 'S' ||
                    (typeof stage.STATUS_ID === 'string' &&
                        stage.STATUS_ID.includes('SUCCESS')) ||
                    (typeof stage.NAME_INIT === 'string' &&
                        stage.NAME_INIT.includes('Успех')),
            ) || null;
        if (!successStage) {
            return {
                stage: null,
                category: null,
            };
        }
        return {
            stage: successStage || null,
            category: stages.category || null,
        };
    }

    async getCategorySmartAct(
        domain: string,
        targetSmart: IPSmart,
    ): Promise<ICategorySmartActData> {
        const data: ICategorySmartActData = {
            category: null,
            stages: [],
        };
        if (!targetSmart?.entityTypeId) {
            return data;
        }
        const cacheKey = this.getCacheKey(domain, targetSmart.entityTypeId);
        const cached = await this.getCachedData(cacheKey);
        if (cached) {
            return cached;
        }
        const { bitrix } = await this.pbx.init(domain);
        const allCategories = await bitrix.category.getList(
            targetSmart.entityTypeId,
        );
        const currentCategory = allCategories.result.categories[0];
        if (!currentCategory) {
            return data;
        }
        const stages = await this.getStages(
            bitrix,
            currentCategory.id.toString(),
        );
        const result: ICategorySmartActData = {
            category: currentCategory,
            stages: stages.result,
        };
        await this.redis
            .getClient()
            .set(cacheKey, JSON.stringify(result), 'EX', this.cacheTtlSeconds);
        return result;
    }

    private getStages(bitrix: BitrixService, categoryId: string) {
        return bitrix.status.getList({ CATEGORY_ID: categoryId });
    }

    private getCacheKey(domain: string, entityTypeId: number | string): string {
        return `${this.cachePrefix}:${domain}:${String(entityTypeId)}`;
    }

    private async getCachedData(
        cacheKey: string,
    ): Promise<ICategorySmartActData | null> {
        const raw = await this.redis.getClient().get(cacheKey);
        if (!raw) {
            return null;
        }
        try {
            return JSON.parse(raw) as ICategorySmartActData;
        } catch {
            return null;
        }
    }
}
