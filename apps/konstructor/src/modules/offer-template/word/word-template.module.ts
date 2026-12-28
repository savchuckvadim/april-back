import { Module } from '@nestjs/common';
import { PortalSessionModule } from '@lib/auth';
import { PrismaService } from '@lib/core/prisma/prisma.service';
import { StorageModule } from '@lib/core/storage/storage.module';
import { LibreOfficeModule } from '@app/konstructor/modules/libre-office/libre-office.module';

// Repositories from parent module
import {
    OfferTemplateRepository,
    OfferTemplatePrismaRepository,
} from '../offer-template/';
import {
    OfferTemplatePortalRepository,
    OfferTemplatePortalPrismaRepository,
} from '../portal/';
import {
    UserSelectedTemplateRepository,
    UserSelectedTemplatePrismaRepository,
} from '../user-selected/';

// Services
import { WordTemplateService } from './services/word-template.service';
import { DownloadTemplateService } from './services/download-template.service';
import { DocumentTagsFileService } from './services/document-tags-file.service';
import { WordTemplatePreviewService } from './services/word-template-preview.service';

// Controllers
import { WordTemplateController } from './controllers/word-template.controller';
import { WordTemplateTagsController } from './controllers/word-template-tags.controller';

@Module({
    // PortalSessionModule: проверка пишущих ручек (@TemplateEditorProtected)
    imports: [StorageModule, LibreOfficeModule, PortalSessionModule],
    providers: [
        PrismaService,

        // Repository providers from parent module
        {
            provide: OfferTemplateRepository,
            useClass: OfferTemplatePrismaRepository,
        },
        {
            provide: OfferTemplatePortalRepository,
            useClass: OfferTemplatePortalPrismaRepository,
        },
        {
            provide: UserSelectedTemplateRepository,
            useClass: UserSelectedTemplatePrismaRepository,
        },

        // Services
        WordTemplateService,
        DownloadTemplateService,
        DocumentTagsFileService,
        WordTemplatePreviewService,
    ],
    controllers: [WordTemplateController, WordTemplateTagsController],
    exports: [
        // Export services for use in other modules
        WordTemplateService,
        DownloadTemplateService,
        DocumentTagsFileService,
    ],
})
export class WordTemplateModule {}
