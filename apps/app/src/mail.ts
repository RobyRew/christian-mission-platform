/**
 * The settings of the email templates (docs/slices/P1-14.md, decision 10), from the settings of `app`: the
 * organisation's name, the origins a link may lead to, the origin of this service, and the address a reply
 * goes to (`MAIL_REPLY_TO`, P-192), which the messages whose entry asks for one carry. Absent, they carry
 * none. Every sender of `app` takes them from here: the role messages (docs/slices/P1-02.md, part 2) and the
 * reply to a visitor (docs/slices/P1-09.md, decision 17).
 */
import type { TemplateSettings } from '@platform/email/templates/render';

import type { AppSettings } from './settings.ts';

export function templateSettings(settings: AppSettings): TemplateSettings {
  return {
    orgName: settings.organisation,
    allowedOrigins: [settings.origin, settings.webOrigin],
    appOrigin: settings.origin,
    ...(settings.replyTo === undefined ? {} : { replyTo: settings.replyTo }),
  };
}
