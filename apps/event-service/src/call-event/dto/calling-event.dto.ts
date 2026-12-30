import {
    IsString,
    IsInt,
    IsOptional,
    IsBoolean,
    ValidateNested,
    IsArray,
    IsEnum,
    IsUUID,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    CallingCommunicationType,
    CallingEventType,
    CallingInitiative,
    CallingResultStatus,
} from '../types/calling-event.enum';

/** Название и код из справочника: тип события, вид связи или инициатива. */
class CallingNameCodeDto {
    @ApiProperty({
        description:
            'Название значения, как его видит менеджер. Из него ' +
            'складываются тексты задач и строк «ОРК История».',
        example: 'Обучение',
        type: String,
    })
    @IsString()
    name: string;

    @ApiProperty({
        description:
            'Код значения в форме. По нему подбирается вариант в списке ' +
            '«ОРК История».',
        example: CallingEventType.edu,
        type: String,
    })
    @IsString()
    code: string;
}

/** Обёртка справочного значения с активным элементом `current`. */
class CallingCurrentDto {
    @ApiProperty({
        description:
            'Выбранное в форме значение. Остальные варианты списка сервер ' +
            'не читает.',
        type: CallingNameCodeDto,
    })
    @ValidateNested()
    @Type(() => CallingNameCodeDto)
    current: CallingNameCodeDto;
}

/** Ссылка на сущность Bitrix по ID. */
class CallingIdDto {
    @ApiProperty({
        description: 'ID сотрудника или контакта в Битрикс24.',
        example: 123,
        type: Number,
    })
    @IsInt()
    ID: number;
}

/** Тип и инициатива коммуникации. */
class CallingCommunicationDto {
    @ApiPropertyOptional({
        description:
            'Вид связи: call — телефон, face — выезд, mail — письмо, edo — ' +
            'ЭДО, signal — сервисный сигнал. Не указан — в «ОРК История» ' +
            'пишем звонок.',
        type: CallingNameCodeDto,
        example: { name: 'Телефон', code: CallingCommunicationType.call },
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => CallingNameCodeDto)
    type?: CallingNameCodeDto;

    @ApiPropertyOptional({
        description:
            'Кто начал общение: incoming — клиент, outgoing — менеджер. Не ' +
            'указано — в «ОРК История» пишем исходящую.',
        type: CallingNameCodeDto,
        example: { name: 'исходящий', code: CallingInitiative.outgoing },
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => CallingNameCodeDto)
    initiative?: CallingNameCodeDto;
}

/** Следующее событие: новая задача или новый срок текущей. */
class CallingPlanDto {
    @ApiProperty({
        description:
            'Срок следующего события по времени портала, в формате ' +
            'ДД.ММ.ГГГГ ЧЧ:ММ:СС. Читается, только если план включён.',
        example: '12.06.2026 10:00:00',
        type: String,
    })
    @IsString()
    deadline: string;

    @ApiProperty({
        description:
            'Тема следующего события: о чём договорились. Попадает в ' +
            'название новой задачи после типа события.',
        example: 'Обучение по продукту',
        type: String,
    })
    @IsString()
    name: string;

    @ApiProperty({
        description:
            'Постановщик новой задачи. Он же автор строки «Запланирован» в ' +
            'списке «ОРК История».',
        type: CallingIdDto,
    })
    @ValidateNested()
    @Type(() => CallingIdDto)
    createdBy: CallingIdDto;

    @ApiProperty({
        description:
            'Ответственный за новую задачу. Он же ответственный в строках ' +
            '«ОРК История» о плане и спонтанных событиях.',
        type: CallingIdDto,
    })
    @ValidateNested()
    @Type(() => CallingIdDto)
    responsibility: CallingIdDto;

    @ApiPropertyOptional({
        description:
            'Контакт, с которым запланировано событие. Может прийти null — ' +
            'контакта нет.',
        type: CallingIdDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => CallingIdDto)
    contact?: CallingIdDto;

    @ApiProperty({
        description:
            'Тип следующего события: обучение, презентация, информация и ' +
            'другие.',
        type: CallingCurrentDto,
    })
    @ValidateNested()
    @Type(() => CallingCurrentDto)
    type: CallingCurrentDto;

    @ApiProperty({
        description:
            'Включён ли план. true — ставится новая задача или сдвигается ' +
            'срок текущей, false — дальше ничего не планируется.',
        example: true,
        type: Boolean,
    })
    @IsBoolean()
    isActive: boolean;

    @ApiPropertyOptional({
        description:
            'Признак «план дальше четырёх месяцев» остался от формы отдела ' +
            'продаж. Сервер его не читает: дальний план ставится как обычный.',
        example: false,
        type: Boolean,
    })
    @IsOptional()
    @IsBoolean()
    isExpired?: boolean;

    @ApiPropertyOptional({
        description:
            'Признак «событие запланировано». Сервер его не читает: есть ли ' +
            'план, решает isActive.',
        example: true,
        type: Boolean,
    })
    @IsOptional()
    @IsBoolean()
    isPlanned?: boolean;

    @ApiProperty({
        description:
            'Как менеджер свяжется с клиентом. Попадает в описание новой ' +
            'задачи и в список «ОРК История».',
        type: CallingCommunicationDto,
    })
    @ValidateNested()
    @Type(() => CallingCommunicationDto)
    communication: CallingCommunicationDto;
}

/** Флаги результатов отчёта (какие события состоялись). */
class CallingReportResultsDto {
    @ApiProperty({
        description: 'Менеджер провёл обучение.',
        example: false,
        type: Boolean,
    })
    @IsBoolean()
    edu: boolean;

    @ApiProperty({
        description: 'Менеджер провёл первичное обучение.',
        example: false,
        type: Boolean,
    })
    @IsBoolean()
    edu_first: boolean;

    @ApiProperty({
        description: 'Менеджер провёл презентацию.',
        example: false,
        type: Boolean,
    })
    @IsBoolean()
    presentation: boolean;

    @ApiProperty({
        description: 'Менеджер отработал сервисный сигнал.',
        example: false,
        type: Boolean,
    })
    @IsBoolean()
    signal: boolean;
}

/** Отчёт об общении с клиентом, состоялось оно или нет. */
class CallingReportDto {
    @ApiPropertyOptional({
        description:
            'Чем закончилось общение. noresult — не состоялось или ' +
            'перенесено; любое другое значение и пустое поле — состоялось.',
        enum: CallingResultStatus,
        example: CallingResultStatus.result,
    })
    @IsOptional()
    @IsEnum(CallingResultStatus)
    resultStatus?: CallingResultStatus;

    @ApiProperty({
        description:
            'Комментарий менеджера. Попадает в задачу, таймлайн, список ' +
            '«ОРК История» и историю в карточке компании.',
        example: 'Договорились о встрече',
        type: String,
    })
    @IsString()
    description: string;

    @ApiProperty({
        description:
            'Что менеджер успел сделать. Сделанное сверх типа задачи ' +
            'пишется в «ОРК История» парой строк: «Запланирован» и ' +
            '«Состоялся».',
        type: CallingReportResultsDto,
    })
    @ValidateNested()
    @Type(() => CallingReportResultsDto)
    results: CallingReportResultsDto;

    @ApiPropertyOptional({
        description:
            'Всё, что менеджер успел сделать: события любого типа, а не ' +
            'только четыре из results. Повторы по коду считаем один раз.',
        type: [CallingNameCodeDto],
        example: [{ name: 'Презентация', code: CallingEventType.presentation }],
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CallingNameCodeDto)
    spontaneous?: CallingNameCodeDto[];

    @ApiPropertyOptional({
        description:
            'Контакт, с которым общался менеджер. Может прийти null — ' +
            'контакта нет.',
        type: CallingIdDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => CallingIdDto)
    contact?: CallingIdDto;

    @ApiProperty({
        description:
            'Как менеджер связался с клиентом. Попадает в список ' +
            '«ОРК История».',
        type: CallingCommunicationDto,
    })
    @ValidateNested()
    @Type(() => CallingCommunicationDto)
    communication: CallingCommunicationDto;
}

/** Текущая задача, по которой менеджер отчитывается. */
export class CallingCurrentTaskDto {
    @ApiProperty({
        description:
            'ID задачи в Битрикс24. По итогам отчёта сервер завершает её ' +
            'или двигает её срок.',
        example: 5512,
        type: Number,
    })
    @IsInt()
    id: number;

    @ApiProperty({
        description:
            'Привязки задачи к CRM: CO_ — компания, D_ — сделка, C_ — ' +
            'контакт. Переходят в строки «ОРК История».',
        type: [String],
        example: ['CO_79753', 'D_74731'],
    })
    @IsArray()
    @IsString({ each: true })
    ufCrmTask: string[];

    @ApiProperty({
        description:
            'Заголовок задачи в Битрикс24 целиком: тип события и тема.',
        example: 'Обучение: April',
        type: String,
    })
    @IsString()
    title: string;

    @ApiProperty({
        description:
            'Код типа события: форма узнаёт его по заголовку задачи. ' +
            'Приходит info, info_garant, commer, presentation, edu, ' +
            'edu_first, signal, call_doc, pere_long, call_collect или ' +
            'fail_work, а если тип не узнали — event.',
        example: CallingEventType.edu,
        type: String,
    })
    @IsString()
    eventType: string;

    @ApiProperty({
        description:
            'Название типа задачи, как его видит менеджер. Попадает в ' +
            'название строки «ОРК История» и в таймлайн.',
        example: 'Обучение',
        type: String,
    })
    @IsString()
    type: string;

    @ApiProperty({
        description: 'Тема задачи: её заголовок без типа события.',
        example: 'April',
        type: String,
    })
    @IsString()
    name: string;

    @ApiProperty({
        description:
            'ID ответственного за задачу. Он же ответственный в строке ' +
            '«ОРК История» об этой задаче.',
        example: 187,
        type: Number,
    })
    @IsInt()
    responsibleId: number;
}

/** Место, где открыто приложение: ID карточки CRM. */
class CallingPlacementOptionsDto {
    @ApiProperty({
        description:
            'ID карточки, из которой открыто приложение, обычно компании. ' +
            'Если в bx нет companyId, сервер берёт компанию отсюда.',
        example: 79753,
        type: Number,
    })
    @IsInt()
    ID: number;
}

class CallingPlacementDto {
    @ApiProperty({
        description: 'Параметры места, где открыто приложение.',
        type: CallingPlacementOptionsDto,
    })
    @ValidateNested()
    @Type(() => CallingPlacementOptionsDto)
    options: CallingPlacementOptionsDto;
}

/** Текущий пользователь (отдел). */
class CallingDepartamentUserDto {
    @ApiProperty({
        description:
            'ID сотрудника, который отправил отчёт. От его имени пишется ' +
            'комментарий к задаче.',
        example: 187,
        type: Number,
    })
    @IsInt()
    ID: number;
}

class CallingDepartamentDto {
    @ApiProperty({
        description: 'Сотрудник, который отправил отчёт.',
        type: CallingDepartamentUserDto,
    })
    @ValidateNested()
    @Type(() => CallingDepartamentUserDto)
    currentUser: CallingDepartamentUserDto;
}

/** CRM-идентификаторы события. */
class CallingBxDto {
    @ApiPropertyOptional({
        description:
            'ID сделки, по которой отчитался менеджер. Может прийти null — ' +
            'тогда пишем только по компании.',
        example: 74731,
        type: Number,
    })
    @IsOptional()
    @IsInt()
    dealId?: number;

    @ApiPropertyOptional({
        description:
            'ID компании, по которой отчитался менеджер. Не указан — берём ' +
            'placement.options.ID.',
        example: 79753,
        type: Number,
    })
    @IsOptional()
    @IsInt()
    companyId?: number;

    @ApiPropertyOptional({
        description:
            'ID рабочей группы Битрикс24, в которую ставится новая задача. ' +
            'Не прислан — группа «ОС Звонки», назначенная порталу в админке.',
        example: 34,
        type: Number,
    })
    @IsOptional()
    @IsInt()
    taskGroupId?: number;
}

/** Отчёт менеджера отдела сервиса о звонке: тело запроса из формы. */
export class CallingEventDto {
    @ApiProperty({
        description: 'Домен портала Битрикс24, с которого пришёл отчёт.',
        example: 'april.bitrix24.ru',
        type: String,
    })
    @IsString()
    domain: string;

    @ApiProperty({
        description:
            'Отчёт об этом общении: итог, комментарий и что успели сделать.',
        type: CallingReportDto,
    })
    @ValidateNested()
    @Type(() => CallingReportDto)
    report: CallingReportDto;

    @ApiProperty({
        description:
            'Следующее событие. Форма присылает блок всегда; включён ли ' +
            'план, говорит isActive.',
        type: CallingPlanDto,
    })
    @ValidateNested()
    @Type(() => CallingPlanDto)
    plan: CallingPlanDto;

    @ApiProperty({
        description:
            'Место в Битрикс24, где открыто приложение. Форма подставляет ' +
            'сюда карточку компании, если нашла её.',
        type: CallingPlacementDto,
    })
    @ValidateNested()
    @Type(() => CallingPlacementDto)
    placement: CallingPlacementDto;

    @ApiPropertyOptional({
        description:
            'Задача, по которой отчитывается менеджер. Может прийти null — ' +
            'отчёт без задачи.',
        type: CallingCurrentTaskDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => CallingCurrentTaskDto)
    currentTask?: CallingCurrentTaskDto;

    @ApiProperty({
        description: 'Блок с сотрудником, который отправил отчёт.',
        type: CallingDepartamentDto,
    })
    @ValidateNested()
    @Type(() => CallingDepartamentDto)
    departament: CallingDepartamentDto;

    @ApiProperty({
        description:
            'Компания, сделка и группа задач, к которым относится отчёт.',
        type: CallingBxDto,
    })
    @ValidateNested()
    @Type(() => CallingBxDto)
    bx: CallingBxDto;

    @ApiPropertyOptional({
        description:
            'Номер отправки (UUID): форма даёт его отчёту один раз. Если ' +
            'ответ потерялся и менеджер отправил тот же отчёт снова, второй ' +
            'раз он не обрабатывается, а сорвавшийся продолжается с места ' +
            'сбоя. Номер помнится сутки, у сорвавшегося — неделю. Не ' +
            'передан — каждый запрос считается новым отчётом.',
        example: '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d',
        type: String,
        format: 'uuid',
    })
    @IsOptional()
    @IsUUID()
    operationId?: string;
}
