import { Injectable } from '@nestjs/common';
import {
    ComplectEntity,
    ComplectService,
    InfogroupEntity,
    InfogroupService,
    InfogroupType,
} from '@lib/garant';
import { ComplectProductTypeEnum } from '@lib/garant/complect/types/complect.type';
import { PackageService } from '@lib/garant/package';
import { PackageEntityDto } from '@lib/garant/package/dto/package-entity.dto';
import { PackageProductTypeEnum } from '@lib/garant/package/types/package.type';
import type { InitSection } from '../lib/init-section';

/**
 * Дополнительные сервисы конструктора: продукты и пакеты Legal Tech,
 * консалтинг, СТАР. Пакеты и консалтинг/СТАР живут в complects и
 * garant_packages (различаются по productType), сервисы LT — инфоблоки группы
 * `lt`. Здесь всё собирается в единый блок init.
 */
export interface IKServiceItem {
    id: number;
    code: string;
    name: string;
    fullName: string;
    shortName: string;
    number: number;
    weight: number;
    abs: number | null;
    color: string | null;
    productType: string;
    /** true — элемент из garant_packages (пакет), false — из complects (продукт) */
    isPackage: boolean;
}

export interface IKServices {
    lt: IKServiceItem[];
    ltPackages: IKServiceItem[];
    consalting: IKServiceItem[];
    star: IKServiceItem[];
}

@Injectable()
export class InitServicesService {
    constructor(
        private readonly complectService: ComplectService,
        private readonly packageService: PackageService,
        private readonly infogroupService: InfogroupService,
    ) {}

    /**
     * `preloaded` — комплекты, уже прочитанные вызывающим (см.
     * InitComplectService.get). Пакеты и группы друг от друга не зависят —
     * читаются одновременно.
     */
    async get(preloaded?: ComplectEntity[] | null): Promise<IKServices> {
        return (await this.read(preloaded)).value;
    }

    /** Сервисы и признак полноты: комплекты, пакеты и группы прочитались */
    async read(
        preloaded?: ComplectEntity[] | null,
    ): Promise<InitSection<IKServices>> {
        const [loadedComplects, loadedPackages, loadedGroups] =
            await Promise.all([
                preloaded === undefined
                    ? this.complectService.findAll()
                    : preloaded,
                this.packageService.findAllOrNull(),
                this.infogroupService.findMany(),
            ]);
        return {
            value: this.build(
                loadedComplects || [],
                loadedPackages || [],
                loadedGroups || [],
            ),
            complete:
                loadedComplects !== null &&
                loadedPackages !== null &&
                loadedGroups !== null,
        };
    }

    private build(
        complects: ComplectEntity[],
        packages: PackageEntityDto[],
        groups: InfogroupEntity[],
    ): IKServices {
        return {
            lt: this.ltServices(groups),
            ltPackages: this.fromPackages(packages, PackageProductTypeEnum.LT),
            consalting: [
                ...this.fromComplects(
                    complects,
                    ComplectProductTypeEnum.CONSALING,
                ),
                ...this.fromPackages(
                    packages,
                    PackageProductTypeEnum.CONSALING,
                ),
            ],
            star: [
                ...this.fromComplects(complects, ComplectProductTypeEnum.STAR),
                ...this.fromPackages(packages, PackageProductTypeEnum.STAR),
            ],
        };
    }

    /** Сервисы LT: вес каждого — его доля в пакете (2 / 5 / 10) */
    private ltServices(groups: InfogroupEntity[]): IKServiceItem[] {
        return groups
            .filter(group => group.type === InfogroupType.LT)
            .flatMap(group => group.infoblocks ?? [])
            .sort((a, b) => a.number - b.number)
            .map(block => ({
                id: Number(block.id),
                code: block.code,
                name: block.name,
                fullName: block.title || block.name,
                shortName: block.name,
                number: block.number,
                weight: Number(block.weight) || 0,
                abs: null,
                color: null,
                productType: PackageProductTypeEnum.LT,
                isPackage: false,
            }));
    }

    private fromComplects(
        complects: ComplectEntity[],
        productType: ComplectProductTypeEnum,
    ): IKServiceItem[] {
        return complects
            .filter(complect => complect.productType === productType)
            .map(complect => ({
                id: Number(complect.id),
                code: complect.code || '',
                name: complect.name || '',
                fullName: complect.fullName || '',
                shortName: complect.shortName || '',
                number: complect.number || 0,
                weight: complect.weight || 0,
                abs: this.getAbs(complect.abs),
                color: complect.color || null,
                productType,
                isPackage: false,
            }));
    }

    private fromPackages(
        packages: PackageEntityDto[],
        productType: PackageProductTypeEnum,
    ): IKServiceItem[] {
        return packages
            .filter(pkg => pkg.productType === productType)
            .map(pkg => ({
                id: Number(pkg.id),
                code: pkg.code || '',
                name: pkg.name || '',
                fullName: pkg.fullName || '',
                shortName: pkg.shortName || '',
                number: pkg.number || 0,
                weight: pkg.weight || 0,
                abs: this.getAbs(pkg.abs),
                color: pkg.color || null,
                productType,
                isPackage: true,
            }));
    }

    private getAbs(abs: string | number | undefined | null): number | null {
        if (abs === undefined || abs === null || abs === '') return null;
        const parsed = Number(abs);
        return Number.isFinite(parsed) ? parsed : null;
    }
}
