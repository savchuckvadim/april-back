# Bitrix Domain Module Guide

Этот документ фиксирует единый стандарт, как в проекте добавлять новые Bitrix REST методы в строготипизированном виде.

## 1) Принцип декомпозиции метода

Любой Bitrix REST метод разбивается на 3 части:

- `EBxNamespace` - префикс пространства (`crm`, `im`, `im.v2`, ...)
- `EBXEntity` - сущность (`deal`, `message`, `activity.todo`, `Event`, ...)
- `EBxMethod` - операция (`get`, `list`, `add`, `subscribe`, ...)

Примеры:

- `crm.activity.todo.add` -> `CRM` + `ACTIVITY_TODO` + `ADD`
- `im.dialog.messages.get` -> `IM` + `DIALOG_MESSAGES` + `GET`
- `im.v2.Event.subscribe` -> `IMV2` + `EVENT` + `SUBSCRIBE`

## 2) Обязательная структура домена

Для каждой новой сущности создаем одинаковый набор файлов:

- `interface/*.interface.ts` - вход/выход метода(ов)
- `schema/*.schema.ts` - соответствие `EBxMethod -> { request, response }`
- `repository/*.repository.ts` - low-level вызовы `callType`/`addCmdBatchType`
- `services/*.service.ts` - обычный сервис
- `services/*.batch.service.ts` - batch-сервис
- `*.module.ts` - экспорт сервисов наружу
- `index.ts` - barrel-экспорт

Это обязательный минимум, чтобы код был предсказуемым во всех доменах.

## 3) Порядок подключения нового метода

### Шаг 1. Обновить enum'ы

- добавить namespace в `core/domain/consts/bitrix-api.enum.ts` (если нужен новый)
- добавить entity в `core/domain/consts/bitrix-entities.enum.ts`
- добавить method в `core/domain/consts/bitrix-api.enum.ts` (если нет существующего)

### Шаг 2. Описать интерфейсы

Создать строгие request/response типы в `interface`.

Правило:

- request содержит только поля REST метода
- response отражает реальный ответ Bitrix (минимум нужных полей)

### Шаг 3. Добавить schema

В `schema/*.schema.ts` описать карту:

- ключ: `EBxMethod.*`
- значение: `{ request, response }`

### Шаг 4. Добавить repository

В repository использовать только типизированные вызовы:

- `bxApi.callType(namespace, entity, method, data)`
- `bxApi.addCmdBatchType(cmd, namespace, entity, method, data)`

Никаких строковых методов внутри бизнес-кода (`'crm.xxx.yyy'`) быть не должно.

### Шаг 5. Добавить service + batch service

- `service` - обычные вызовы
- `batch service` - накопление batch команд

### Шаг 6. Обновить общую схему API

В `core/domain/schema/bitirix-api.schema.ts`:

- импортировать `*Schema` нового домена
- добавить в `BXApiSchema` по соответствующему namespace/entity

### Шаг 7. Обновить экспорты

- `domain/<group>/index.ts`
- при необходимости агрегирующие модули (`bx-crm-domain.module.ts`, `bx-chat-domain.module.ts`)

### Шаг 8. Обновить `bitrix.service.ts`

Добавить:

- поле обычного сервиса (`bitrix.<domain>`)
- поле batch-сервиса (`bitrix.batch.<domain>`)
- `init<Domain>()` и вызов в `init()`

После этого модуль доступен снаружи единообразно:

- `bitrix.activityTodo.add(...)`
- `bitrix.imV2Event.get(...)`
- `bitrix.batch.dialogMessage.get(...)`

## 4) Шаблон репозитория

```ts
export class SomeRepository {
    constructor(private readonly bxApi: BitrixBaseApi) {}

    async get(data: SomeGetRequest) {
        return await this.bxApi.callType(
            EBxNamespace.CRM,
            EBXEntity.SOME_ENTITY,
            EBxMethod.GET,
            data,
        );
    }

    getBtch(cmdCode: string, data: SomeGetRequest) {
        return this.bxApi.addCmdBatchType(
            cmdCode,
            EBxNamespace.CRM,
            EBXEntity.SOME_ENTITY,
            EBxMethod.GET,
            data,
        );
    }
}
```

## 5) Реализованные эталонные домены

В рамках текущего рефакторинга добавлены:

- `crm.activity.todo` (todo activity):
  - `BxActivityTodoService`
  - `BxActivityTodoBatchService`
- `im.dialog.messages.get`:
  - `BxDialogMessageService`
  - `BxDialogMessageBatchService`
- `im.v2.Event.subscribe/get`:
  - `BxImV2EventService`
  - `BxImV2EventBatchService`

Домены sales-хуков (2026-08):

- `crm.entity.mergeBatch` — `BxCrmEntityService` (`bitrix.crmEntity`).
  **Осознанное отступление от гайда: batch-сервиса НЕТ.** Метод разрушающий
  (сущности-жертвы удаляются) и медленный (~2 с) — в HTTP-batch упирается в
  OPERATION_TIME_LIMIT, а частичный отказ внутри батча нельзя корректно
  разобрать. Только последовательные одиночные вызовы.
- `crm.duplicate.findbycomm` — `BxDuplicateService` / `BxDuplicateBatchService`.
- `crm.requisite.link.*` — `BxRequisiteLinkService` / `BxRequisiteLinkBatchService`.
- Связи items: `lead.contactItems{Get,Set,Delete}`, `company.contactItems*`,
  `contact.companyItems*`, `deal.contactItems{Get,Delete}` (+ batch-варианты).
- `crm.timeline.comment.list` — `timeline.getTimelineComments`.
- `crm.activity.binding.add/delete` batch — `batch.activity.addBinding/deleteBinding`
  (сырой addCmdBatch: параметры ПЛОСКИЕ, обёртка fields ломает метод — боевой лог 2026-07-27).
- `crm.activity.binding.list` — `bitrix.activity.bindingList(activityId)` → `IBXActivityBinding[]`
  (`entityTypeId`, `entityId`; одним ответом, без страниц; параметр плоский; поля — по MCP b24-dev-mcp,
  метод помечен «развитие остановлено», замены в документации нет). Нужен сканеру звонков, чтобы по
  делу из карточки контакта найти компанию (2026-11).
- Привязки задач `UF_CRM_TASK` — util `taskCrmBinding/parseTaskCrmBinding/mergeTaskCrmBindings`
  (`domain/tasks/task/lib/task-crm-binding.util.ts`) вместо magic strings `'CO_' + id`.

Домены AI-аналитики ОП (2026-09):

- `crm.stagehistory.list` — `BxStageHistoryService` / `BxStageHistoryBatchService`
  (`bitrix.stageHistory.list/listAll`, `bitrix.batch.stageHistory.list`). Параметры
  (`entityTypeId`, `filter`, `order`, `select`, `start`) и поля ответа (`ID`, `TYPE_ID`,
  `OWNER_ID`, `CREATED_TIME`, `CATEGORY_ID`, `STAGE_ID`, `STAGE_SEMANTIC_ID`) — строго по
  официальной документации (MCP b24-dev-mcp); `listAll` — курсор `>ID` + `order ID ASC`
  + `start: -1`, как `BxItemRepository.listAll`. Фильтр типизирован `CrmFilterType<T>`
  (`domain/crm/type/crm-request.type.ts`) — ключи с модификаторами без magic strings.

Движение сделок (2026-11):

- `crm.timeline.logmessage.add` — служебная лог-запись таймлайна
  (`bitrix.timeline.addLogMessage`, `bitrix.batch.timeline.addLogMessage`), тот же
  домен `timeline`, entity `TIMELINE_LOG_MESSAGE` (`'timeline.logmessage'`). Поля
  (`entityTypeId`, `entityId`, `title`, `text`, `iconCode`) внутри `fields` — строго по
  официальной документации (MCP b24-dev-mcp).

Дайджест kpi-sales: задачи дня (2026-12):

- `tasks.task.history.list` — `bitrix.task.historyList(request)`, `bitrix.batch.task.historyList(cmd, request)`
  (домен `task`, метод `HISTORY_LIST` уже был в enum'ах — схема переписана с `any` на типы). Параметры
  (`taskId`, `filter: { FIELD }`, `order`) и ответ `{ list: [...] }` — строго по MCP b24-dev-mcp; `start`
  взят из примера документации (дочитка по `next`). Типы и коды полей событий —
  `interface/task-history.interface.ts` (`BX_TASK_HISTORY_FIELD`). У DEADLINE значения — unix-секунды
  строкой, у STATUS — код статуса; порядок событий не гарантирован — сортировать самим. Метод на одну
  задачу: в batch — одна команда на задачу.

Лента заявки RPA (2026-12, поставка и перезаключение):

- `rpa.timeline.listForItem` и `rpa.comment.add/update/delete`: `BxRpaTimelineService`
  (`bitrix.rpaTimeline.listAll/addComment/updateComment/deleteComment`). Параметры и ответ по MCP
  b24-dev-mcp; методы помечены «развитие остановлено», замены в документации нет. Страница ленты
  50 записей, новые первыми. Текст комментария отдаётся как записан: BB-разметка и адреса ссылок на
  месте. Правит и удаляет комментарий его автор или администратор портала. `rpa.comment.update` без
  поля `files` открепляет файлы комментария. Batch-сервиса нет: записей у заявки единицы, и порядок
  в ленте задаёт порядок вызовов.

Домены поддержки клиентов (2026-10, `@lib/support`):

- `imopenlines.v2.Session.list` — `BxImOpenlinesV2SessionService` / `BxImOpenlinesV2SessionBatchService`
  (`bitrix.imOpenlinesV2Session.list/listAll`, `bitrix.batch.imOpenlinesV2Session.list`). Namespace
  `IMOPENLINES_V2` + entity `SESSION_V2` (`'Session'`, PascalCase как в REST). Параметры и ответ — по MCP.
  Статус `answered` = «взят оператором», а не «клиенту ответили».
- `im.v2.Chat.Message.tail` — `BxImV2ChatMessageService` / `BxImV2ChatMessageBatchService`
  (`bitrix.imV2ChatMessage.tail`, `bitrix.batch.imV2ChatMessage.tail`). **Метода нет в официальной
  документации (MCP, 26.10.2026)**, но портал отвечает и пускает его в batch; типы сняты с живого
  april-dev. Правило владельца: где у Битрикса есть v2 — берём v2, поэтому вместо `im.dialog.messages.get`.
- `imopenlines.session.join` — `BxImOpenlinesOperatorSessionService` / `...BatchService`
  (`bitrix.imOpenlinesOperatorSession.join`). Entity `SESSION` (`'session'`) + method `JOIN`.
  Пользователь ключа присоединяется к диалогу линии, оператор не меняется (ответ клиенту из Support API).

## 6) Как использовать в командах

### Bridge (IM)

- подписка: `bitrix.imV2Event.subscribe({})`
- polling: `bitrix.imV2Event.get({ limit, offset })`
- загрузка текста: `bitrix.dialogMessage.get({ DIALOG_ID, LIMIT })`
- отправка ответа: `bitrix.message.add({ DIALOG_ID, MESSAGE, REPLY_ID, ... })`

### Missed calls todo

- создание todo: `bitrix.batch.activityTodo.add(cmd, payload)`

## 7) Финальный чеклист перед merge

- [ ] enum'ы обновлены
- [ ] интерфейсы request/response есть
- [ ] schema добавлена
- [ ] repository + batch методы есть
- [ ] service + batch service есть
- [ ] module + index экспорты есть
- [ ] `BXApiSchema` обновлена
- [ ] `bitrix.service.ts` подключен
- [ ] команды используют typed API, а не строковые REST методы
- [ ] eslint по измененным файлам зеленый
