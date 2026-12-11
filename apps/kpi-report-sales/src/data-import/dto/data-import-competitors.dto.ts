import { ApiProperty } from '@nestjs/swagger';
import {
    ImportPreviewBrandCount,
    ImportPreviewCompetitors,
    ImportPreviewRawCount,
} from '@lib/data-import';
import {
    PBX_CONCURENT_BRAND_CODES,
    PbxConcurentBrandCode,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';

export class DataImportBrandCountDto implements ImportPreviewBrandCount {
    @ApiProperty({
        description: 'Код бренда — item-код поля «Конкуренты».',
        type: String,
        enum: Object.values(PBX_CONCURENT_BRAND_CODES),
        example: 'action',
    })
    brand: PbxConcurentBrandCode;

    @ApiProperty({
        description: 'Название бренда для людей.',
        type: String,
        example: 'Актион',
    })
    brandTitle: string;

    @ApiProperty({
        description: 'Комплект; нет — null.',
        type: String,
        nullable: true,
        example: 'Главбух',
    })
    kit: string | null;

    @ApiProperty({
        description: 'Сколько строк с этим брендом и комплектом.',
        type: Number,
        example: 12,
    })
    count: number;
}

export class DataImportRawCountDto implements ImportPreviewRawCount {
    @ApiProperty({
        description: 'Нераспознанный текст конкурента как в файле.',
        type: String,
        example: 'Непонятная система',
    })
    raw: string;

    @ApiProperty({
        description: 'Сколько строк с таким текстом.',
        type: Number,
        example: 2,
    })
    count: number;
}

export class DataImportCompetitorsDto implements ImportPreviewCompetitors {
    @ApiProperty({
        description: 'Строк с распознанным конкурентом.',
        type: Number,
        example: 45,
    })
    recognizedRows: number;

    @ApiProperty({
        description: 'Строк с нераспознанным конкурентом — уйдут в «Другое».',
        type: Number,
        example: 2,
    })
    unrecognizedRows: number;

    @ApiProperty({
        description: 'Распознанные бренды и комплекты по частоте.',
        type: [DataImportBrandCountDto],
    })
    recognized: DataImportBrandCountDto[];

    @ApiProperty({
        description:
            'Нераспознанные написания по частоте — кандидаты в словарь.',
        type: [DataImportRawCountDto],
    })
    unrecognized: DataImportRawCountDto[];
}
