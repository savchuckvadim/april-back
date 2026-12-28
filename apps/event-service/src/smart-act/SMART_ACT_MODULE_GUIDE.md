# Модуль `smart-act` — описание

Модуль синхронизирует **смарт‑процесс «Акт оказанных услуг» (`service_act`)** с **сервисными сделками** портала Bitrix24. Работает на любом портале, где есть такой смарт‑процесс, его поля и воронка «Сервис»; чего‑то нет — понятная ошибка до первой записи.

Идея: по договору длиной N месяцев на каждый месяц должен существовать ровно один смарт‑акт. Акты за прошедшие месяцы должны быть закрыты (успех), акт за текущий месяц — в работе. Товарные строки и количество (`quantity`) должны соответствовать сроку договора и оплаченным месяцам. Модуль приводит реальное состояние CRM к этому «эталону» и ставит ответственному задачи‑предупреждения о недостающих данных.

---

## 1. Концептуальное описание (что делается с каждой сделкой по шагам)

**Запуск алгоритма:**
- **По расписанию — четверг, 20:25** (планировщик из модуля [`deals-schedule`](../deals-schedule/services/shcedler.service.ts)), на порталах с настройкой «Пересчёт актов по четвергам» (`acts_refresh_enabled`; не задана — только gsr). Прогон без `dealId` — по всем подходящим сделкам, итог или ошибка приходят в Telegram.
- **По вебхуку из Bitrix** (`POST /smart-by-deal-act/ork-deal-acts-webhook`) — точечный запуск, обычно с конкретным `dealId`.

Алгоритм обрабатывает **все открытые + проигранные** сервисные сделки (либо одну сделку по `dealId`). Для каждой сделки:

### Шаг 1. Сбор данных сделки
- Берётся сделка из категории `service_base` с полями: компания (`COMPANY_ID`), ответственный (`ASSIGNED_BY_ID`), стадия, поля периода договора **`contract_start` («с»)** и **`contract_end` («по»)**.
- Берутся **товарные строки сделки** (`productRow.list`, ownerType = `D`). Из первой строки:
  - `productQuantity` = `quantity` первой строки;
  - `productCoefficient` = множитель из **названия единицы измерения** (`measureName`): содержит «24» → 24, «12» → 12, «6» → 6, «3» → 3, иначе 1. Это «упаковка» лицензии: сколько месяцев покрывает одна единица товара.
- Берутся **существующие смарт‑акты** сделки (`item.list` смарта `service_act`, `parentId2 = dealId`). У каждого определяются: роль стадии (`new` / `planned` / `inwork` / `success` / `fail`), сырой `stageId` (для ранжирования переходов по SORT), период `from`/`to` (UF‑поля `…PERIOD_FROM`/`…PERIOD_TO`), количество (`…PRODUCT_COUNT`). В имени поля стоит номер смарта, на каждом портале свой (на gsr — 13), поэтому имена читаются у Битрикса.

> **Модель стадий акта** (жизненный цикл по SORT): Новая(NEW) → **Запланирован**(PREPARATION)=`planned` → **Выписан**(CLIENT)=`inwork` (в работе) → «У клиента»/«Оплачен» (ручные промежуточные) → **Сдан/Успех**(SEMANTICS=S)=`success`. Отказ/Не состоялся (SEMANTICS=F)=`fail`. Алгоритм выставляет «эталон»: прошедшие месяцы → Сдан, текущий → Выписан, будущие → Запланирован; и **двигает стадию только вперёд по SORT** (ручные «У клиента»/«Оплачен» и уже закрытые не откатывает).

### Шаг 2. Расчёт периода договора (в месяцах)
Из дат `from`/`to` считается (`DealPerodDataService`):
- **`totalMonths`** — длина договора в месяцах. Полные календарные месяцы + округление «по половине месяца» (остаток ≥ 15 дней → +1 месяц).
- **`passedMonths`** — сколько полных месяцев уже прошло на сегодня.
- **`currentMonth`** — текущий месяц договора (`passedMonths + 1`, но не больше `totalMonths`); `0`, если договор ещё не начался.
- **`remainingMonths`** — сколько осталось.

### Шаг 3. Построение плана сверки (reconcile) по сделке
Сравнивается «ожидаемое» с «фактическим» и формируется список действий (`actions`):

1. **Нет данных** (`notify_responsible_missing_data`): пустая дата «с»/«по» или нет товаров → дальше ничего не меняем, только предупреждаем.
2. **Договор не начался** (`skip_contract_not_started`): `currentMonth ≤ 0` → ничего не делаем.
3. **Сдвиг начала договора под лицензию** (`align_contract_start_one_month_license`): если коэффициент ∈ {6, 12, 24} и календарная длина договора ровно на 1 месяц больше, чем `qty × коэффициент` (оплаченные месяцы) → дату «с» нужно сдвинуть на месяц вперёд (лишний календарный месяц — ошибка ввода).
4. **Удалить «не состоявшиеся» акты** (`remove_failed_acts`): есть акты в стадии `fail` → удалить, чтобы не искажали расчёт.
5. **Создать недостающие акты** (`create_new_act`): фактическое число актов меньше ожидаемого. Ожидаемое = `totalMonths` (акты создаются **на весь срок договора сразу**, а не только до текущего месяца).
6. **Удалить лишние акты** (`remove_extra_acts`): актов больше `totalMonths` (укоротили договор задним числом).
7. **Закрыть акты** (`close_inprogress_act`): за прошедшие месяцы акты должны быть в `success`.
8. **Увеличить/уменьшить товары** (`increase_deal_products` / `decrease_deal_products`): `quantity` строк сделки подгоняется под потолок (не больше месяцев договора и не опережая число закрытых актов) либо сокращается под срок договора.
9. Если ничего не нужно — `nothing_to_do`.

Дополнительно строятся **календарные слоты** `expectedActPeriods` — по одному на каждый месяц договора, с точными `from`/`to` (первый слот начинается с даты «с», последний кончается датой «по»).

### Шаг 4. Применение плана к CRM
- Если был сдвиг даты начала договора — **обновляется UF‑поле «с»**, в таймлайн сделки пишется комментарий, и **план пересчитывается заново** (т.к. изменились месяцы и слоты).
- Для каждой сделки выполняется синхронизация актов (`syncDealActsFromPlan`):
  1. Подгоняется `quantity` товарных строк сделки под план.
  2. Удаляются `fail`‑акты (если есть действие).
  3. **Цикл по слотам месяцев 1..N (весь договор)**: для каждого месяца ищется существующий акт с совпадающим периодом:
     - нет акта → **создаётся**: прошедший месяц → `success` (Сдан), текущий → `inwork` (Выписан), будущий → `planned` (Запланирован); в него копируются товарные строки (доля на 1 месяц);
     - акт есть → **стадия двигается вперёд по SORT** до целевой для слота (`ensureStageForward`): назад не откатывает, ручные «У клиента»/«Оплачен» и закрытый «Сдан» не трогает;
     - даты акта не совпали со слотом → **правятся `from`/`to`**;
     - товарные строки акта синхронизируются с долей на месяц.
  4. Удаляются лишние акты сверх нормы (если есть действие).
- ⚠️ До старта договора (`currentMonth ≤ 0`, `skip_contract_not_started`) акты **не создаются** — будущие «Запланирован» появятся при первом прогоне после начала договора.
- В конце **ставятся задачи‑предупреждения** ответственному: о сдвиге даты, об отсутствии компании / даты «с» / даты «по» / товаров.

### Что попадает в товарную строку акта
Строка сделки «разбивается» на 1 месяц: цена за единицу = `(цена × qty_строки) / месяцы_покрытия`, `discountSum / месяцы`, `quantity = 1`, владелец — элемент смарт‑процесса (`ownerType = DYNAMIC_{entityTypeId}`). Запись делается только если текущие строки акта отличаются от желаемых.

---

## 2. Техническое описание (как исполняется по структуре модуля)

### Точка входа
- **`controllers/deal-act.controller.ts`** — `POST /smart-by-deal-act/ork-deal-acts-webhook`. Принимает `BxWebHookDto` (берёт `auth.domain`) и опциональный `dealId`. Только кладёт задачу в очередь через `SmartActQueueService` — синхронной обработки в HTTP нет.
- **`services/queue/smart-act.queue.service.ts`** — `dispatch(QueueNames.SERVICE_GENERATE_ACTS, JobNames.SERVICE_GENERATE_ACTS, { domain, dealId })`.
- **`queue/smart-act.processor.ts`** — `@Processor(SERVICE_GENERATE_ACTS)`; на `@Process` вызывает `ActNProductHandlerUseCase.execute(domain, dealId, withTasks)`. Без `dealId` (весь портал) шлёт в Telegram сводку (`acts-refresh-summary.util.ts`) или ошибку.

### Use‑cases (`usecases/`)
- **`act-n-product-handler.use-case.ts`** — оркестратор. `@Injectable`, инжектит только `PBXService` + другие use‑case/сервисы. Bitrix‑инстанс получает локально через `this.pbx.init(domain)` (см. правило про race condition). Делает: reconcile → сдвиг даты «с» (+ повторный reconcile) → `syncDealActsFromPlan` по каждому плану → батч задач‑предупреждений (`SmartActWarningTaskService`, создаётся через `new` с локальным `bitrix`).
- **`ork-acts-reconcile-plan.use-case.ts`** — чистая бизнес‑логика плана. `buildDealPlan(item)` считает `actsSummury` / `monthPeriodSummary` / `productsSummary`, формирует `actions: IReconcileActionPlanItem[]` и `expectedActPeriods`. Тип действия — `TReconcileActionType`.
- **`ork-acts-update.use-case.ts`** — загрузка данных: сделки (`OrkDealsService`) + товарные строки (`OrkActsProductRowsService`) + смарт‑акты (`SmartActItemsService`). Возвращает `IDealWithRows[]`. После каждой сделки — пауза 2 с, чтобы пересчёт всего портала не занимал Битрикс.
- **`usecases/utils/act-slot-sync.util.ts`** — чистые функции матчинга акта со слотом: `coerceSmartActId`, `isoDatesRoughlyEqual` (допуск ±1 сутки), `periodMatchesSlot`, `findUnusedActMatchingSlot`, **`resolveCreateStageForSlot(monthIndex, passedMonths)` → `'success' | 'inwork' | 'planned'`** (целевая стадия слота: прошедший → success, текущий → inwork, будущий → planned). Покрыто `act-slot-sync.util.spec.ts`.

### Сделки и периоды (`services/ork-deals/`)
- **`ork-deals.service.ts`** — `load`: читает `fail` + `open` сделки и считает каждой месяцы → `IOrkDeal { deal, periodData }`.
- Чтение сделок воронки и поля `contract_start`/`contract_end` — общие с остальными расписаниями: [`service-deals`](../service-deals).
- **`deal-perod-data.service.ts`** — весь расчёт месяцев (`totalMonths` с округлением по половине месяца, `passedMonths`, `currentMonth`, `remainingMonths`).
- **`utils/build-contract-act-periods.util.ts`** — `buildContractActPeriods(from, to, count)` → массив слотов `IContractActPeriodSlot { monthIndex, from, to }`.
- **`utils/deal-license-calendar-one-month-shift.util.ts`** — паттерн «лицензия N мес. + 1 лишний календарный» → новая дата «с».

### Смарт‑процесс актов (`services/smart/`)
- **`act-smart.resolver.ts`** (`@Injectable`) — смарт‑процесс актов на портале и имена его полей (`crm.item.fields`, кэш 10 минут).
- **`smart-act-items.service.ts`** (`@Injectable`) — чтение смарт‑актов сделки (`getSmartActItemsByDeal`), маппинг элемента в `IActSmartItemResult` (включая сырой `stageId`). **`getItemStageType(item)` → `TStageType`** определяет роль стадии по `stageId` (`includes('NEW'/'SUCCESS'/'FAIL'/'CLIENT')`, иначе `planned`). Тип `TStageType = 'new' | 'planned' | 'inwork' | 'success' | 'fail'`.
- **`category-smart-act.service.ts`** (`@Injectable`) — категории/стадии смарта с кэшем в Redis (TTL 30 мин). `isNewStage/isSuccessStage/isFailStage/isInWorkStage`, `getSmartStageDataForCreate` → `{ new, planned, inwork, success }` (резолв `STATUS_ID`: planned=PREPARATION, inwork=CLIENT, success=SEMANTICS S).
- **`smart-act.service.ts`** (создаётся через `new`, не провайдер) — мутации акта: `createSmartAct(dto)` (стадия по `dto.stageType` через `resolveStageData`), **`ensureStageForward(id, currentStageId, targetStageType)`** (переход стадии только вперёд по SORT — не откатывает назад/не реанимирует Сдан; покрыто `smart-act.service.spec.ts`), `updateSmartActFromTo`, `delete`. Заголовок акта — «с … по …».
- **`smart-product-row.service.ts`** + **`utils/deal-product-row-monthly.util.ts`** — расчёт и запись товарных строк акта (доля на 1 месяц), сравнение снимков перед `productRow.set` (флаг `SMART_ACT_PRODUCT_ROWS_SYNC`).
- **`smart-deal-product-row.service.ts`** — изменение `quantity` строк **сделки** по действиям increase/decrease (флаг `SMART_ACT_DEAL_QTY_SYNC`), затем рефреш строк в плане.
- **`utils/deal-product-coefficient.util.ts`** — коэффициент из `measureName`.

### Задачи и таймлайн (`services/task/`, `services/timeline/`)
- **`smart-act-plan-warning.constants.ts`** — словарь предупреждений `SMART_ACT_PLAN_WARNINGS` и тип `SmartActPlanWarningKind`.
- **`smart-act-plan-warning-from-plan.util.ts`** — из плана собирает список предупреждений (нет компании / «с» / «по» / товаров).
- **`smart-act-task-warning.service.ts`** (через `new`) — ставит задачи Bitrix батчем (`batch.task.add` + `callBatchWithConcurrency(1)`), привязка к сделке/компании через `UF_CRM_TASK`.
- **`smart-act.timeline.service.ts`** (через `new`) — комментарий в таймлайн сделки о сдвиге даты начала.

### Регистрация
- **`smart-act.module.ts`** — импортирует `PBXModule`, `PbxSmartItemFieldsModule`, `RedisModule`, `QueueModule`; провайдеры — `@Injectable`‑сервисы и use‑cases. Сервисы, требующие конкретного `bitrix`‑инстанса (`SmartActService`, `SmartProductRowService`, `SmartDealProductRowService`, `SmartActWarningTaskService`, `SmartActTimelineChangeContractStartService`, `OrkActsProductRowsService`), создаются через `new(bitrix, …)` внутри use‑case — намеренно, чтобы избежать race condition с `this.bitrix`.

### Поток данных (кратко)
```
webhook → SmartActQueueService.send → очередь SERVICE_GENERATE_ACTS
       → SmartActProcessor → ActNProductHandlerUseCase.execute
            → OrkActsReconcilePlanUseCase.execute
                 → OrkActsUpdateUseCase.execute (сделки + товары + смарт-акты)
                 → buildDealPlan (actions + слоты)
            → сдвиг даты «с» (опц.) → повторный reconcile
            → syncDealActsFromPlan (delete fail / create на весь договор / ensureStageForward / update from-to / товары / remove extra)
            → задачи-предупреждения (батч)
```

### Ключевые места про стадии акта (важно для будущего рефакторинга)
Стадия акта проходит через несколько слоёв, и **новый тип стадии нужно добавлять согласованно во всех**:
1. `TStageType` — union ролей стадий (`smart-act-items.service.ts`).
2. `getItemStageType` — распознавание роли существующего акта по `stageId` (`smart-act-items.service.ts`).
3. `CategorySmartActService` — `isXStage` + резолв `STATUS_ID` для создания (`getSmartStageDataForCreate`: new/planned/inwork/success).
4. `resolveCreateStageForSlot` — какую стадию назначать слоту месяца (`act-slot-sync.util.ts`).
5. `OrkActsReconcilePlanUseCase` — подсчёт `actsSummury` (что считать closed/inprogress/fail) и формирование `actions`.
6. `SmartActService.resolveStageData` / `createSmartAct` — маппинг `stageType → STATUS_ID` при создании.
7. `SmartActService.ensureStageForward` — переходы стадий существующих актов (ранжирование по SORT).
8. `ActNProductHandlerUseCase.syncDealActsFromPlan` — вызовы создания/переходов по слотам.

> Стадии узнаются по стандартным номерам Битрикса (`NEW`, `PREPARATION`, `CLIENT`, `SUCCESS`, `FAIL`). Перед включением на новом портале проверьте, что смарт‑процесс создан с ними.
