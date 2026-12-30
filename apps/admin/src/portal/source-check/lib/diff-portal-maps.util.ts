import type { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PortalMapDifference } from '../portal-source-check.types';
import { flattenPortalMap } from './flatten-portal-map.util';

export interface PortalMapsDiff {
    /** Сколько номеров сверено (объединение двух карт). */
    compared: number;
    differences: PortalMapDifference[];
}

/** Пустое значение и отсутствие кода для читающего кода — одно и то же. */
const valueAt = (map: ReadonlyMap<string, string>, path: string) =>
    map.get(path) || null;

/** Расхождения карты Laravel и своей сборки по номерам, которые читает код. */
export function diffPortalMaps(laravel: IPortal, own: IPortal): PortalMapsDiff {
    const left = flattenPortalMap(laravel);
    const right = flattenPortalMap(own);
    const paths = new Set([...left.keys(), ...right.keys()]);
    const differences: PortalMapDifference[] = [];

    for (const path of paths) {
        const before = valueAt(left, path);
        const after = valueAt(right, path);
        if (before === after) continue;
        differences.push({
            kind:
                after === null
                    ? 'missing_own'
                    : before === null
                      ? 'missing_laravel'
                      : 'changed',
            path,
            laravel: before,
            own: after,
        });
    }
    return { compared: paths.size, differences };
}
