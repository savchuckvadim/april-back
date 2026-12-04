import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { IBXListItem } from '@/modules/bitrix/domain/list-item/interface/bx-list-item.interface';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';

/**
 * «Есть ли уже строка с этим кодом» в списке KPI/истории — прямым
 * `lists.element.get` по ELEMENT_CODE, без batch-аккумулятора инстанса.
 * Общий для дедупа финалов (KpiListFlowService.flowDedup), «Дослать KPI» и
 * проверки перед повтором отчёта.
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим BitrixService.
 */
export class KpiListElementLookup {
    private readonly logger = new Logger(KpiListElementLookup.name);

    constructor(private readonly bitrix: BitrixService) {}

    /**
     * ID существующего элемента с этим кодом; null — не найден/ошибка.
     *
     * Адресация — ТОЛЬКО через штатный параметр `ELEMENT_CODE`
     * (первоклассный параметр lists.element.get), а не через
     * `filter { '=CODE': … }`: фильтр по CODE у списков ненадёжен — REST
     * молча выбрасывает неподдержанный ключ и отдаёт ПЕРВУЮ СТРАНИЦУ всех
     * элементов. На боевом портале (тысячи записей KPI) существующий финал в
     * страницу не попадал → false negative → `lists.element.add` с занятым
     * кодом падал в result_error, и повторный финал (отказ/продажа) МОЛЧА
     * терялся — владелец видел только отчётную запись (todo2508-02 №8).
     * `ELEMENT_CODE` возвращает ровно этот элемент независимо от размера
     * списка; отсутствие элемента приходит пустым результатом либо ошибкой —
     * оба случая корректно дают null (ветка add).
     */
    async findIdByCode(
        list: IPBXList,
        elementCode: string,
    ): Promise<number | null> {
        try {
            const response = (await this.bitrix.listItem.get({
                IBLOCK_ID: String(list.bitrixId),
                ELEMENT_CODE: elementCode,
                select: ['ID', 'CODE'],
            })) as { result?: IBXListItem[] };
            const found = (response?.result ?? []).find(
                item => String(item.CODE) === elementCode,
            );
            const id = Number(found?.ID);
            return Number.isFinite(id) && id > 0 ? id : null;
        } catch (error) {
            /*
             * «Элемента нет» у Битрикса — тоже ошибка чтения, поэтому любой
             * сбой (не найден/сеть/права) ведёт в add: Битрикс сам отклонит
             * дубликат кода, а потерять продажу из-за сбоя проверки нельзя.
             * Лог — debug, не warn: штатный первый финал проходит эту ветку.
             */
            this.logger.debug(
                `элемент ${elementCode} не прочитан (считаем отсутствующим): ${String(error)}`,
            );
            return null;
        }
    }
}
