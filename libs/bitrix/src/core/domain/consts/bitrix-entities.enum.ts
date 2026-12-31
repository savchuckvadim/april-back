export enum EBXEntity {
    DEAL = 'deal',
    COMPANY = 'company',
    CONTACT = 'contact',
    LEAD = 'lead',
    TASK = 'task',
    ITEM = 'item',
    ELEMENT = 'element',
    TYPE = 'type',
    TIMELINE_COMMENT = 'timeline.comment',
    /** crm.timeline.logmessage.add — служебная лог-запись таймлайна. */
    TIMELINE_LOG_MESSAGE = 'timeline.logmessage',
    /** rpa.timeline.* — лента элемента RPA. */
    TIMELINE = 'timeline',
    /** rpa.comment.* — комментарии в ленте элемента RPA. */
    COMMENT = 'comment',
    /** crm.stagehistory.list — история движения по стадиям (лиды, сделки, счета, смарт-процессы). */
    STAGE_HISTORY = 'stagehistory',
    PRODUCT_ROW = 'productrow',
    USER_FIELD = 'userfield',
    USER_FIELD_CONFIG = 'userfieldconfig',
    USER_FIELD_ENUMERATION = 'userfield.enumeration',
    LISTS = 'lists',
    ACTIVITY = 'activity',
    ACTIVITY_TODO = 'activity.todo',
    FILE = 'file',
    CATEGORY = 'category',
    STATUS = 'status',
    MEASURE = 'measure',
    STAGE = 'stage',
    PRODUCT = 'product',
    RPA = 'rpa',
    REQUISITE = 'requisite',
    REQUISITE_PRESET = 'requisite.preset',
    REQUISITE_LINK = 'requisite.link',
    /** crm.entity.* — операции над «любой» CRM-сущностью (mergeBatch). */
    CRM_ENTITY = 'entity',
    /** crm.duplicate.* — штатный поиск дублей (findbycomm). */
    DUPLICATE = 'duplicate',
    RECENT = 'recent',
    /** im.notify.system.* — системные уведомления пользователю. */
    NOTIFY_SYSTEM = 'notify.system',
    MESSAGE = 'message',
    DIALOG_MESSAGES = 'dialog.messages',
    EVENT = 'Event',
    USER = 'user',
    CHAT = 'chat',
    DIALOG = 'dialog',
    FOLDER = 'folder',
    STORAGE = 'storage',
    WORKFLOW = 'workflow',
    CHECKLIST_ITEM = 'checklistitem',

    // Chat bots
    BOT = 'bot',
    BOT_LIFECYCLE = '', // entity-less методы: imbot.register / imbot.unregister / imbot.update
    COMMAND = 'command',
    // imbot.v2 — сущности с PascalCase, как требует REST-строка метода
    BOT_V2 = 'Bot',
    CHAT_V2 = 'Chat',
    COMMAND_V2 = 'Command',
    CHAT_MESSAGE_V2 = 'Chat.Message',
    REVISION = 'Revision',
    // imopenlines
    BOT_SESSION = 'bot.session',
    /** imopenlines.v2.Session.* — сессии (диалоги) открытых линий, PascalCase как в REST. */
    SESSION_V2 = 'Session',
    /** imopenlines.session.* — действия оператора с диалогом (join). */
    SESSION = 'session',
    // sonet_group — entity-less методы: sonet_group.create / update / get / delete
    // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values -- намеренно '' как у BOT_LIFECYCLE (entity-less)
    SONET_GROUP = '',
    /** calendar.settings.get — основные настройки календаря портала. */
    SETTINGS = 'settings',
}
