import { Module } from '@nestjs/common';
import { MailModule, SmtpNetworkProbe } from '@lib/mail';
import { VendorSettingsModule } from '@lib/portal-lib/store/vendor-settings/vendor-settings.module';
import { MailSettingsController } from './mail-settings.controller';
import { MailSettingsSaveService } from './services/mail-settings-save.service';
import { MailSettingsStatusService } from './services/mail-settings-status.service';
import { MailSettingsTestService } from './services/mail-settings-test.service';

/** Ручки `admin/mail-settings` — только в apps/admin. */
@Module({
    imports: [MailModule, VendorSettingsModule],
    controllers: [MailSettingsController],
    providers: [
        MailSettingsStatusService,
        MailSettingsSaveService,
        MailSettingsTestService,
        SmtpNetworkProbe,
    ],
})
export class MailSettingsAdminModule {}
