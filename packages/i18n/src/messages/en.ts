/**
 * The words of the interfaces in English, the base language: this module defines the keys. A `{name}` in a
 * text is a hole that `translate` fills.
 */
export const en = {
  'shell.skip': 'Skip to content',
  'shell.menu': 'Menu',
  'shell.close': 'Close',
  'shell.main': 'Main menu',
  'shell.home': '{organisation}, home page',
  'shell.language': 'Language',
  'shell.apply': 'Apply',
  'shell.donate': 'Donate',

  'nav.mission': 'Mission',
  'nav.about': 'About',
  'nav.resources': 'Resources',
  'nav.rules': 'Rules & preparation',
  'nav.getInvolved': 'Get involved',
  'nav.contact': 'Contact',
  'nav.privacy': 'Privacy',
  'nav.terms': 'Terms',
  'nav.calendar': 'Calendar',

  'footer.label': 'Footer',
  'footer.site': 'Explore',
  'footer.legal': 'Legal',

  'error.notFound.title': 'Page not found',
  'error.notFound.text':
    'There is no page at this address. It may have moved, or the link may be wrong.',
  'error.server.title': 'Something went wrong',
  'error.server.text': 'This page could not be shown. Please try again in a moment.',
  'error.home': 'Home page',

  // The home page (docs/slices/P1-06.md, decision 25). The defaults of each public state hold no year, date,
  // place or price (SEA-04): a season's own words carry those. A key ending in `.one`, `.few` or `.other`
  // is a plural form, chosen by `plural`.
  'home.state.announced.headline': 'The next mission is on its way',
  'home.state.announced.sentence':
    'The dates are set. Read what the mission is about and get ready to join the team.',
  'home.state.registration_open.headline': 'Applications are open',
  'home.state.registration_open.sentence':
    'Serve children on a mission with a team that works together. Apply now and we will guide you through each step.',
  'home.state.preparation.headline': 'The team is getting ready',
  'home.state.preparation.sentence':
    'Training, rules and resources for everyone taking part. Sign in to see what you need before we leave.',
  'home.state.in_mission.headline': 'We are there now',
  'home.state.in_mission.sentence':
    'The team is with the children right now. Your gifts and your prayers carry this work.',
  'home.state.thanks.headline': 'Thank you for this season',
  'home.state.thanks.sentence':
    'Together we served many children. Thank you to every volunteer, family and giver who made it possible.',
  'home.evergreen.headline': '{organisation}',
  'home.action.notify': 'Get notified',
  'home.action.signIn': 'Sign in',
  'home.countdown.days.one': 'day',
  'home.countdown.days.few': 'days',
  'home.countdown.days.other': 'days',
  'home.countdown.sentence.one': '{count} day until the mission',
  'home.countdown.sentence.few': '{count} days until the mission',
  'home.countdown.sentence.other': '{count} days until the mission',
  'home.countdown.hours': 'hours',
  'home.countdown.minutes': 'minutes',
  'home.countdown.seconds': 'seconds',
  'home.countdown.startsZone': 'Starts {date} at {time} ({zone})',
  'home.countdown.startsLocal': 'Starts {date} at {time}, your time',
  'home.countdown.now': 'We are there now',
  'home.countdown.pause': 'Pause',
  'home.countdown.play': 'Play',
  'home.facts.when': 'When',
  'home.facts.registrationOpens': 'Registration opens',
  'home.facts.applyBy': 'Apply by',
  'home.facts.contribution': 'Contribution',
  'home.facts.otherRegions': 'Other regions',
  'home.prepare.heading': 'Get ready',
  'home.prepare.resources': 'Guides, songs and materials for the camp days.',
  'home.prepare.rules': 'What we ask of each volunteer, and how to prepare.',
  'home.prepare.calendar': 'Training days, departures and every key date.',
  'home.story.label': 'Our story',
  'home.finalCall.line': 'Ready to join the team?',

  // The form engine (docs/slices/P1-11.md): the words around a question, and one message for each code an
  // answer is refused with. A hole is filled from the question's settings, never from the answer.
  'forms.required': 'required',
  'forms.optional': 'optional',
  'forms.yes': 'Yes',
  'forms.no': 'No',
  'forms.rating': '{value} of {scale}',
  'forms.notAnswered': 'Not answered',
  'forms.fileAttached': 'File attached',
  'forms.error.required': 'Answer this question.',
  'forms.error.too_long': 'Use fewer characters: {max} at most.',
  'forms.error.control_character': 'Remove tabs and other special or invisible characters.',
  'forms.error.markup': 'Put a space after each < sign, or remove it.',
  'forms.error.not_a_number': 'Enter a number using digits only, for example 12 or 2.5.',
  'forms.error.not_integer': 'Enter a whole number, without decimals.',
  'forms.error.out_of_range': 'Use a value within the allowed range.',
  'forms.error.out_of_range.between': 'Use a value from {min} to {max}.',
  'forms.error.out_of_range.atLeast': 'Use a value of at least {min}.',
  'forms.error.out_of_range.atMost': 'Use a value of at most {max}.',
  'forms.error.not_a_date': 'Enter a date that exists, for example 2027-07-15.',
  'forms.error.unknown_option': 'Choose one of the options shown.',
  'forms.error.too_few': 'Choose at least {min} of the options.',
  'forms.error.too_many': 'Choose at most {max} of the options.',
  'forms.error.not_a_file': 'Attach the file again.',
  'forms.error.unknown_question': 'This form has changed. Reload the page and try again.',
  'forms.error.wrong_type': 'This answer could not be read. Answer the question again.',

  // The footer of every email (docs/slices/P0-08.md): the base template's one line under the message.
  'email.footer.automatic': 'This message was sent by {organisation}.',

  // The words of the templates (docs/slices/P1-14.md, decisions 2 to 4): for each key of the catalogue its
  // subject, preheader, heading, paragraphs and button. A subject names no person and no outcome. The
  // `email.notice.digest.*`, `email.notice.alert.*` and `email.notice.footerLink` lines are the notices'
  // counts and their footer link.
  'email.application.received.subject': 'An update on your application for {season}',
  'email.application.received.preheader':
    'Open this message to read the news about your application.',
  'email.application.received.heading': 'Your application has arrived',
  'email.application.received.p1':
    'Hello {givenName}, thank you for applying to {season} with {organisation}.',
  'email.application.received.p2':
    'We have received your application. The team will read it and write to you again when there is news.',
  'email.application.received.action': 'View application',
  'email.application.in_review.subject': 'An update on your application for {season}',
  'email.application.in_review.preheader':
    'Open this message to read the news about your application.',
  'email.application.in_review.heading': 'Your application is being reviewed',
  'email.application.in_review.p1':
    'Hello {givenName}, the team of {organisation} has started reviewing your application for {season}.',
  'email.application.in_review.p2':
    'There is nothing you need to do for now. We will write to you again when a decision has been made.',
  'email.application.in_review.action': 'View application',
  'email.application.accepted.subject': 'An update on your application for {season}',
  'email.application.accepted.preheader':
    'Open this message to read the news about your application.',
  'email.application.accepted.heading': 'Your application has been accepted',
  'email.application.accepted.p1':
    'Hello {givenName}, we are glad to tell you that your application for {season} has been accepted.',
  'email.application.accepted.p2':
    '{organisation} will send you the next steps and what to prepare before the season begins.',
  'email.application.accepted.action': 'View application',
  'email.application.waitlisted.subject': 'An update on your application for {season}',
  'email.application.waitlisted.preheader':
    'Open this message to read the news about your application.',
  'email.application.waitlisted.heading': 'You are on the waiting list',
  'email.application.waitlisted.p1':
    'Hello {givenName}, thank you for your application for {season}. All places are taken for now, so your application is on the waiting list.',
  'email.application.waitlisted.p2':
    'If a place opens, {organisation} will write to you. You do not need to apply again.',
  'email.application.waitlisted.action': 'View application',
  'email.application.declined.subject': 'An update on your application for {season}',
  'email.application.declined.preheader':
    'Open this message to read the news about your application.',
  'email.application.declined.heading': 'About your application',
  'email.application.declined.p1':
    'Hello {givenName}, thank you for applying to {season}. After careful thought, we are not able to offer you a place this time.',
  'email.application.declined.p2':
    'We are grateful for your interest in {organisation} and hope to hear from you again.',
  'email.application.declined.action': 'View application',
  'email.application.withdrawn.subject': 'An update on your application for {season}',
  'email.application.withdrawn.preheader':
    'Open this message to read the news about your application.',
  'email.application.withdrawn.heading': 'Your application has been withdrawn',
  'email.application.withdrawn.p1':
    'Hello {givenName}, your application for {season} has been withdrawn.',
  'email.application.withdrawn.p2':
    'If this was not your wish, or you change your mind, please contact {organisation}.',
  'email.application.withdrawn.action': 'View application',
  'email.guardian.consent_request.subject': 'A request for consent to an application',
  'email.guardian.consent_request.preheader':
    'An application for {season} needs the consent of a parent or guardian.',
  'email.guardian.consent_request.heading': 'Consent for an application',
  'email.guardian.consent_request.p1':
    'Hello {guardianName}, {applicantName} has applied to {season} with {organisation} and named you as their parent or guardian.',
  'email.guardian.consent_request.p2':
    'The application can go ahead only with your consent. Please read it, then give or refuse your consent.',
  'email.guardian.consent_request.p3':
    'If you know nothing of this application, you can ignore this message: nothing will happen without your consent.',
  'email.guardian.consent_request.action': 'Review request',
  'email.contact.reply.subject': 'A reply to your message',
  'email.contact.reply.preheader': 'We have answered the message you sent us.',
  'email.contact.reply.heading': 'Thank you for writing',
  'email.contact.reply.p1': 'Thank you for writing to {organisation}. Here is our reply.',
  'email.role.waiting.subject': 'A role is waiting for your second sign-in step',
  'email.role.waiting.preheader': 'Add a second sign-in step to start using it.',
  'email.role.waiting.heading': 'Your new role is waiting',
  'email.role.waiting.p1': 'Hello {givenName}, you have been given the role {role} for {scope}.',
  'email.role.waiting.p2':
    'The role becomes active once your account has a second sign-in step, such as a passkey or an authenticator app. Until then it gives no access.',
  'email.role.waiting.action': 'Set up sign-in',
  'email.role.active.subject': 'Your role is now active',
  'email.role.active.preheader': 'You can start using it today.',
  'email.role.active.heading': 'Your role is active',
  'email.role.active.p1': 'Hello {givenName}, your role {role} for {scope} is now active.',
  'email.role.active.p2': 'You can use it the next time you sign in.',
  'email.role.active.action': 'Sign in',
  'email.role.activated.subject': 'A role you granted is now active',
  'email.role.activated.preheader': 'The person has added a second sign-in step.',
  'email.role.activated.heading': 'A role you granted is active',
  'email.role.activated.p1':
    'Hello {givenName}, {personName} has added a second sign-in step, so the role {role} for {scope} that you granted is now active.',
  'email.notice.application_digest.subject': 'Daily summary of new applications',
  'email.notice.application_digest.preheader': 'New applications are waiting for review.',
  'email.notice.application_digest.heading': 'New applications',
  'email.notice.application_digest.p1':
    'These seasons received applications since the last summary.',
  'email.notice.application_digest.action': 'Open applications',
  'email.notice.contact_alert.subject': 'New messages in the inbox',
  'email.notice.contact_alert.preheader': 'Messages addressed to you are waiting.',
  'email.notice.contact_alert.heading': 'New messages for you',
  'email.notice.contact_alert.p1':
    'New messages sent through the contact form and addressed to you are waiting in the inbox. Open the inbox to read them.',
  'email.notice.contact_alert.action': 'Open the inbox',
  'email.notice.digest.season':
    '{season} — new applications: {submitted}; waiting for review: {waiting}.',
  'email.notice.digest.more': 'And {count} more seasons.',
  'email.notice.alert.count': 'Messages waiting: {count}.',
  'email.notice.footerLink': 'Change these emails',

  // P1-07: the tone of a `rule_cards` card, said to a screen reader beside its title (decision 9).
  'blocks.ruleCards.do': 'Do',
  'blocks.ruleCards.dont': "Don't",
  'blocks.ruleCards.bring': 'Bring',
  'blocks.ruleCards.note': 'Good to know',

  // The six content pages (docs/slices/P1-07.md, part 1).
  'pages.empty.text': 'This page is being written. Please come back soon.',
  'pages.about.description': 'Who we are, what we do and the people who do it.',
  'pages.mission.description':
    'The next mission: its dates, the contribution and how to take part.',
  'pages.rules.description': 'How we serve together, what to wear and what to bring.',
  'pages.getInvolved.description': 'Ways to take part, to give and to prepare.',
  'pages.privacy.description': 'What this site and its applications do with personal data.',
  'pages.terms.description': 'The terms for using this site and its applications.',
  'mission.none': 'The next mission has not been announced yet.',
  'mission.dates': 'Dates',
  'mission.date.registrationOpens': 'Registration opens',
  'mission.date.registrationCloses': 'Registration closes',
  'mission.date.trainingDay': 'Training day',
  'mission.date.start': 'The mission begins',
  'mission.date.end': 'The mission ends',
  'mission.date.evaluationDay': 'Evaluation day',
  'mission.training.venue': 'Venue',
  'mission.training.address': 'Address',
  'mission.training.hour': 'Time',
  'mission.costs': 'Contribution by region',
  'getInvolved.packing': 'Packing list',

  // The public resources (docs/slices/P1-08.md, part 1).
  'resources.public.heading': 'Resources',
  'resources.public.seasons': 'Seasons',
  'resources.public.allSeasons': 'All seasons',
  'resources.public.pastSeasons': 'Past seasons',
  'resources.public.kinds': 'Type',
  'resources.public.allKinds': 'All types',
  'resources.public.kind.lesson': 'Lessons',
  'resources.public.kind.song': 'Songs',
  'resources.public.kind.planning': 'Planning',
  'resources.public.kind.game': 'Games',
  'resources.public.pastSeason': 'past season',
  'resources.public.language.en': 'English',
  'resources.public.language.ro': 'Romanian',
  'resources.public.language.es': 'Spanish',
  'resources.public.pdf': 'PDF in {language}, {size}',
  'resources.public.link': 'Link in {language}',
  'resources.public.emptySeason': 'Nothing has been published for this season yet.',
  'resources.public.emptyAll': 'No resources have been published yet. Please come back soon.',
  'resources.public.toAllSeasons': 'See all seasons',

  // Contact and location proposals (docs/slices/P1-09.md, part 1).
  'contact.description': 'Write to the mission team, or propose a place for a future mission.',
  'contact.intro': 'Write to us with a question and the right person will answer you by email.',
  'contact.form.heading': 'Write to us',
  'contact.form.required': 'Every field is required.',
  'contact.label.name': 'Your name',
  'contact.label.email': 'Your email address',
  'contact.label.route': 'Who should read it',
  'contact.label.body': 'Your message',
  'contact.hint.email': 'We use it only to answer you.',
  'contact.hint.length': 'At least {min} characters.',
  'contact.route.general': 'The mission team',
  'contact.route.location': 'Location proposals',
  'contact.send': 'Send message',
  'contact.noscript':
    'This form needs JavaScript, which checks that a person is sending it. Turn JavaScript on to send the form.',
  'contact.unavailable': 'The form is not available at the moment. Please try again later.',
  'contact.limit':
    'Several forms have been sent from your connection in a short time. Please wait a while and send again.',
  'contact.resend': 'Please send the form again. What you wrote is still here.',
  'contact.unreadable':
    'The form could not be read as it was sent. Please fill it in and send it again.',
  'contact.botCheck': 'We could not confirm that a person sent the form. Please send it again.',
  'contact.failed':
    'The form could not be sent just now. What you wrote is still here; please try again in a few minutes.',
  'contact.summary': 'Some fields need your attention',
  'contact.error.blank': 'Fill in this field.',
  'contact.error.too_short': 'Write at least {min} characters.',
  'contact.error.too_long': 'Use fewer characters: {max} at most.',
  'contact.error.markup': 'Put a space after each < sign, or remove it.',
  'contact.error.control_character': 'Remove tabs and other special or invisible characters.',
  'contact.error.address': 'Enter a whole email address, without spaces.',
  'contact.error.choice': 'Choose one of the options shown.',
  // Marked for the legal review (docs/slices/P1-09.md, Open 8): the sentence under the two forms about how
  // what is sent is used, written by the build until the owner gives it with a link to the privacy notice.
  'contact.privacy':
    'We use your name and email address, and in a proposal your phone number and the place you suggest, only to answer you and to consider what you sent.',
  'contact.privacy.link': 'How we handle personal data',
  'contact.honeypot': 'Leave this field empty',
  'contact.thanks.heading': 'Thank you for writing',
  'contact.thanks.text':
    'Your message has reached the team. The answer will come by email, in English.',
  'contact.thanks.again': 'Write another message',
  'contact.location.heading': 'Do you know a place for a mission?',
  'contact.location.text':
    'Tell us about a school, a church or a yard where a future mission could take place.',
  'contact.location.action': 'Propose a location',
  'proposal.heading': 'Propose a location',
  'proposal.intro':
    'Tell us about a place where a future mission could take place. The team reads every proposal and answers by email.',
  'proposal.description': 'Propose a school, a church or a yard as the place of a future mission.',
  'proposal.required': 'Every field is required unless it says optional.',
  'proposal.group.you': 'About you',
  'proposal.group.place': 'Where it is',
  'proposal.group.site': 'The site',
  'proposal.group.why': 'Why there',
  'proposal.label.phone': 'Your phone number',
  'proposal.label.country': 'Country',
  'proposal.label.region': 'Region or county',
  'proposal.label.place': 'Town or village',
  'proposal.label.site': 'Kind of site',
  'proposal.label.siteDetail': 'Describe the site',
  'proposal.label.aim': 'What the mission could do there',
  'proposal.label.reason': 'Why this place',
  'proposal.hint.phone': 'Only if you would also like a call.',
  'proposal.hint.siteDetail': 'Required when you choose Other.',
  'proposal.choose.country': 'Choose a country',
  'proposal.site.school': 'School',
  'proposal.site.church': 'Church',
  'proposal.site.yard': 'Yard or open ground',
  'proposal.site.other': 'Other',
  'proposal.error.phone': 'Use only digits, spaces and the signs + ( ) - .',
  'proposal.error.siteDetail': 'Describe the site when you choose Other.',
  'proposal.send': 'Send proposal',
  'proposal.thanks.heading': 'Thank you for your proposal',
  'proposal.thanks.text':
    'Your proposal has reached the team. The answer will come by email, in English.',
  'proposal.thanks.again': 'Propose another location',
} as const;

export type MessageKey = keyof typeof en;
