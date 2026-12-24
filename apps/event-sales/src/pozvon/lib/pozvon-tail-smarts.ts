import type { ColdSmartInfos } from '../../cold-hook-v2/services/relations/cold-relations.types';
import { presUfKey } from '../../presentation-flow/services/pres-element-fields.builder';
import {
    presOpenStageIds,
    presStageId,
} from '../../presentation-flow/services/pres-stage.resolver';
import { zprUfKey } from '../../zpr-flow/services/zpr-element-fields.builder';
import {
    zprOpenStageIds,
    zprStageId,
} from '../../zpr-flow/services/zpr-stage.resolver';
import { PozvonTailSmart } from './pozvon-tails';

/** Что прозвону нужно знать о смарте, чтобы найти и закрыть его элементы. */
export interface PozvonSmartSpec {
    smart: PozvonTailSmart;
    entityTypeId: number;
    /** Стадии, в которых элемент считается открытым. */
    openStageIds: string[];
    /** Стадия закрытия; undefined — на портале её нет, элементы не закрыть. */
    closeStageId: string | undefined;
    /** Ключ поля «компания»; undefined — поля на портале нет. */
    companyKey: string | undefined;
    /** Ключи полей-ссылок на сделки. */
    dealKeys: string[];
}

const present = (keys: Array<string | undefined>): string[] =>
    keys.filter((key): key is string => Boolean(key));

/**
 * Смарты портала для закрытия хвостов: те же поля связи и те же стадии
 * закрытия, что у холодного обзвона (`cold-relations-collector` / `-closer`).
 * Смарт не установлен — его в списке нет, ни одного запроса.
 */
export const pozvonSmartSpecs = ({
    pres,
    zpr,
}: ColdSmartInfos): PozvonSmartSpec[] => [
    ...(pres
        ? [
              {
                  smart: 'pres' as const,
                  entityTypeId: pres.entityTypeId,
                  openStageIds: presOpenStageIds(pres),
                  closeStageId: presStageId(pres, 'pres_noresult'),
                  companyKey: presUfKey(pres, 'PRES_COMPANY'),
                  dealKeys: present([
                      presUfKey(pres, 'PRES_BASE_DEAL'),
                      presUfKey(pres, 'PRES_DEAL'),
                      presUfKey(pres, 'PRES_TMC_DEAL'),
                  ]),
              },
          ]
        : []),
    ...(zpr
        ? [
              {
                  smart: 'zpr' as const,
                  entityTypeId: zpr.entityTypeId,
                  openStageIds: zprOpenStageIds(zpr),
                  closeStageId: zprStageId(zpr, 'zpr_fail'),
                  companyKey: zprUfKey(zpr, 'ZPR_COMPANY'),
                  dealKeys: present([
                      zprUfKey(zpr, 'ZPR_BASE_DEAL'),
                      zprUfKey(zpr, 'ZPR_PRES_DEAL'),
                  ]),
              },
          ]
        : []),
];
