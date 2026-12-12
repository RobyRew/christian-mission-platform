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
  'nav.rules': 'Rules & packing',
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
  'home.prepare.calendar': 'Every key date of the season, from registration to the mission.',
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
  // The key dates (docs/slices/P1-S2.md).
  'pages.calendar.description':
    'The key dates of each season, from registration to the evaluation day.',
  'calendar.none': 'There are no dates to show yet.',
  'calendar.past': 'Past',
  'calendar.startTime': 'at {time} ({zone})',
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
  'getInvolved.letter.title': 'Support letter',
  'getInvolved.letter.text':
    'A letter to give to your church, family and friends when you ask them to support your mission.',
  'getInvolved.letter.download': 'Download ({language})',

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
  'resources.public.kind.support_letter': 'Letters',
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
  'contact.thanks.again': 'Write another',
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
  'proposal.thanks.again': 'Propose another',

  // The application (docs/slices/P1-12.md, part 1): the steps (decision 14), each field's label and the one
  // sentence under it that says why it is asked (decision 8, 04 §4.1; the pastor's included, D-13), the
  // options of the lists (decision 8a), one message for each code of `FieldError`, the status words, and the
  // sentences that say the pastor's or the guardian's group was given and when (decision 7).
  'apply.step.about': 'About you',
  'apply.step.contact': 'Contact details',
  'apply.step.church': 'Church',
  'apply.step.help': 'How you can help',
  'apply.step.health': 'Health and emergency',
  'apply.step.guardian': 'Parent or guardian',
  'apply.step.dependents': 'Children travelling with you',
  'apply.step.season': 'Questions for this season',
  'apply.step.consents': 'Consents',
  'apply.step.review': 'Review and send',
  'apply.field.email.label': 'Email address',
  'apply.field.email.purpose':
    'We write to you about your application at this address, the one you signed in with.',
  'apply.field.givenName.label': 'Given name',
  'apply.field.givenName.purpose': 'So the team knows who you are and what to call you.',
  'apply.field.familyName.label': 'Family name',
  'apply.field.familyName.purpose':
    'With your given name, it tells you apart from other people who apply.',
  'apply.field.birthDate.label': 'Date of birth',
  'apply.field.birthDate.purpose':
    'Your age on the first day of the mission decides whether a parent or guardian must consent.',
  'apply.field.languages.label': 'Languages you speak',
  'apply.field.languages.purpose':
    'The teams are formed so that each one can talk with the children and with each other.',
  'apply.field.otherLanguage.label': 'Other language',
  'apply.field.otherLanguage.purpose': 'Name the language you speak that is not in the list.',
  'apply.field.tshirtSize.label': 'T-shirt size',
  'apply.field.tshirtSize.purpose': 'The team orders the mission T-shirts by size.',
  'apply.field.tshirtFit.label': 'T-shirt cut',
  'apply.field.tshirtFit.purpose': 'The T-shirts come in two cuts; choose the one you prefer.',
  'apply.field.phoneCountry.label': 'Country code',
  'apply.field.phoneCountry.purpose':
    'The country of your phone number, which gives its calling code. Choose it before you type the number.',
  'apply.field.phone.label': 'Phone number',
  'apply.field.phone.purpose': 'So the team can reach you quickly before and during the mission.',
  'apply.field.country.label': 'Country of residence',
  'apply.field.country.purpose':
    'It sets your region, which decides your contribution and your regional coordinator.',
  'apply.field.city.label': 'Town or city',
  'apply.field.city.purpose': 'It helps the team plan travel to the mission.',
  'apply.field.postalAddress.label': 'Postal address',
  'apply.field.postalAddress.purpose': 'Optional, for anything the team needs to send you by post.',
  'apply.field.church.label': 'Your church',
  'apply.field.church.purpose': 'The team likes to know which church you belong to.',
  'apply.field.pastor.name.label': "Your pastor's name",
  'apply.field.pastor.name.purpose':
    'The team keeps it so it knows who leads your church; it is not used to contact your pastor. It is stored encrypted.',
  'apply.field.pastor.phoneCountry.label': "Country code of your pastor's phone",
  'apply.field.pastor.phoneCountry.purpose':
    "The country of your pastor's phone number, which gives its calling code. Choose it before you type the number. It is stored encrypted.",
  'apply.field.pastor.phone.label': "Your pastor's phone number",
  'apply.field.pastor.phone.purpose':
    'Give a phone number, an email address or both. They are stored encrypted.',
  'apply.field.pastor.email.label': "Your pastor's email address",
  'apply.field.pastor.email.purpose':
    'Give an email address, a phone number or both. They are stored encrypted.',
  'apply.field.service.label': 'Your service in church or in the community',
  'apply.field.service.purpose': 'It shows the team the experience you bring.',
  'apply.field.experienceChildren.label': 'Your experience with children',
  'apply.field.experienceChildren.purpose':
    'The mission works with children, so the team needs to know what you have done before. If you have no experience yet, write that.',
  'apply.field.earlierTrips.label': 'Earlier mission trips',
  'apply.field.earlierTrips.purpose':
    'It helps the team place you where your experience is most useful. If this is your first trip, write that.',
  'apply.field.helpDuring.label': 'How you would like to help during the mission',
  'apply.field.helpDuring.purpose':
    'The team uses your choices to plan the activities of each day.',
  'apply.field.helpDuringOther.label': 'Another way to help during the mission',
  'apply.field.helpDuringOther.purpose': 'Describe the way to help that is not in the list.',
  'apply.field.helpBefore.label': 'How you would like to help before the mission',
  'apply.field.helpBefore.purpose':
    'Much of the work happens before the team leaves; this tells the team where you can join in.',
  'apply.field.helpBeforeOther.label': 'Another way to help before the mission',
  'apply.field.helpBeforeOther.purpose': 'Describe the way to help that is not in the list.',
  'apply.field.serveWith.label': 'I would like to serve with…',
  'apply.field.serveWith.purpose':
    'Optional. The team keeps your wish in mind when it forms the teams; it binds nobody.',
  'apply.field.preferredLocation.label': 'Preferred location',
  'apply.field.preferredLocation.purpose':
    'Optional. The team keeps your wish in mind when it places you; it binds nobody.',
  'apply.field.medical.hasNeeds.label': 'Do you have medical needs, allergies or a special diet?',
  'apply.field.medical.hasNeeds.purpose':
    'So the team can look after you during the mission. If you answer Yes, fill in at least one of the three fields that appear. These answers are stored encrypted.',
  'apply.field.medical.needs.label': 'Medical needs',
  'apply.field.medical.needs.purpose':
    'Conditions or medicines the team should know about to look after you.',
  'apply.field.medical.allergies.label': 'Allergies',
  'apply.field.medical.allergies.purpose':
    'Allergies to food, medicines or anything else, so that they can be avoided.',
  'apply.field.medical.diet.label': 'Diet',
  'apply.field.medical.diet.purpose':
    'What you cannot or do not eat, so that meals can be planned for you.',
  'apply.field.emergency.name.label': "Emergency contact's name",
  'apply.field.emergency.name.purpose':
    'The person the team calls if something happens to you during the mission.',
  'apply.field.emergency.relationship.label': 'Their relationship to you',
  'apply.field.emergency.relationship.purpose':
    'It tells the team who they are calling, for example a parent, a spouse or a friend.',
  'apply.field.emergency.phoneCountry.label': "Country code of the emergency contact's phone",
  'apply.field.emergency.phoneCountry.purpose':
    "The country of the emergency contact's phone number, which gives its calling code. Choose it before you type the number.",
  'apply.field.emergency.phone.label': "Emergency contact's phone number",
  'apply.field.emergency.phone.purpose':
    'A number where they can be reached; it must be different from your own.',
  'apply.field.guardian.name.label': "Parent or guardian's name",
  'apply.field.guardian.name.purpose':
    'You are under 18 on the first day of the mission, so a parent or guardian must consent to your application. Their details are stored encrypted.',
  'apply.field.guardian.relationship.label': 'Their relationship to you',
  'apply.field.guardian.relationship.purpose':
    'For example mother, father or legal guardian. It tells the team who consents for you. It is stored encrypted.',
  'apply.field.guardian.phoneCountry.label': "Country code of your parent or guardian's phone",
  'apply.field.guardian.phoneCountry.purpose':
    "The country of your parent or guardian's phone number, which gives its calling code. Choose it before you type the number. It is stored encrypted.",
  'apply.field.guardian.phone.label': "Parent or guardian's phone number",
  'apply.field.guardian.phone.purpose':
    'The team can record their consent by phone. Give a phone number, an email address or both. They are stored encrypted.',
  'apply.field.guardian.email.label': "Parent or guardian's email address",
  'apply.field.guardian.email.purpose':
    'We send them a link to this address so that they can give their consent. Give an email address, a phone number or both. They are stored encrypted.',
  'apply.field.guardian.locale.label': 'Their language',
  'apply.field.guardian.locale.purpose':
    'The language of the email we send them. It is stored encrypted.',
  'apply.field.hasDependents.label': 'Are children travelling with you?',
  'apply.field.hasDependents.purpose':
    "Children who travel with you count in the team's numbers and orders.",
  'apply.field.dependent.name.label': "Child's name",
  'apply.field.dependent.name.purpose': 'So the team knows who travels with you.',
  'apply.field.dependent.age.label': "Child's age",
  'apply.field.dependent.age.purpose':
    'Their age on the first day of the mission, from 0 to 17, so the team can plan what they need. Anyone who is 18 or older applies for themselves.',
  'apply.field.dependent.tshirtSize.label': "Child's T-shirt size",
  'apply.field.dependent.tshirtSize.purpose':
    'Children who travel with you are counted in the T-shirt order too.',
  'apply.field.consents.privacy.label': 'I have read the privacy notice',
  'apply.field.consents.privacy.purpose':
    'It says what is done with your data; your application can be sent only once you have read it.',
  'apply.field.consents.conduct.label': 'I have read the participation rules and will follow them',
  'apply.field.consents.conduct.purpose':
    'Everyone who serves on the mission agrees to the same rules.',
  'apply.field.consents.photo.label': 'Photographs and recordings',
  'apply.field.consents.photo.purpose':
    'It tells the team whether pictures in which you appear may be published.',
  'apply.field.consents.newsletter.label': 'News by email',
  'apply.field.consents.newsletter.purpose': 'Optional. Leave it unticked if you do not want it.',
  'apply.option.helpDuring.teach_lessons': 'Teaching Bible lessons',
  'apply.option.helpDuring.teach_verses': 'Teaching memory verses',
  'apply.option.helpDuring.crafts': 'Crafts',
  'apply.option.helpDuring.sports': 'Sports',
  'apply.option.helpDuring.games': 'Games',
  'apply.option.helpDuring.songs': 'Songs and music',
  'apply.option.helpDuring.counsel_children': 'Counselling children',
  'apply.option.helpDuring.chapel': 'Chapel and worship',
  'apply.option.helpDuring.other': 'Something else',
  'apply.option.helpBefore.prayer': 'Praying for the mission',
  'apply.option.helpBefore.games': 'Preparing games',
  'apply.option.helpBefore.skits': 'Preparing skits',
  'apply.option.helpBefore.training_others': 'Training other volunteers',
  'apply.option.helpBefore.fundraising': 'Raising funds',
  'apply.option.helpBefore.donations': 'Collecting donations',
  'apply.option.helpBefore.other': 'Something else',
  'apply.option.tshirtSizes.xs': 'Size XS',
  'apply.option.tshirtSizes.s': 'Size S',
  'apply.option.tshirtSizes.m': 'Size M',
  'apply.option.tshirtSizes.l': 'Size L',
  'apply.option.tshirtSizes.xl': 'Size XL',
  'apply.option.tshirtSizes.xxl': 'Size XXL',
  'apply.option.tshirtSizes.xxxl': 'Size XXXL',
  'apply.option.tshirtFits.fitted': 'Fitted cut',
  'apply.option.tshirtFits.straight': 'Straight cut',
  'apply.option.childSizes.2-4': '2–4 years',
  'apply.option.childSizes.5-6': '5–6 years',
  'apply.option.childSizes.7-8': '7–8 years',
  'apply.option.childSizes.9-11': '9–11 years',
  'apply.option.childSizes.12-14': '12–14 years',
  'apply.option.languages.ro': 'Romanian',
  'apply.option.languages.en': 'English',
  'apply.option.languages.es': 'Spanish',
  'apply.option.languages.ru': 'Russian',
  'apply.option.languages.uk': 'Ukrainian',
  'apply.option.languages.fr': 'French',
  'apply.option.languages.de': 'German',
  'apply.option.languages.it': 'Italian',
  'apply.option.languages.hu': 'Hungarian',
  'apply.option.languages.other': 'Another language',
  'apply.error.required': 'Fill in this field.',
  'apply.error.too_long': 'Use fewer characters.',
  'apply.error.control_character': 'Remove tabs and other special or invisible characters.',
  'apply.error.markup': 'Put a space after each < sign, or remove it.',
  'apply.error.not_a_date': 'Enter a date that exists, for example 2008-07-15.',
  'apply.error.out_of_range': 'Use a value within the allowed range.',
  'apply.error.unknown_option': 'Choose one of the options shown.',
  'apply.error.too_few': 'Choose at least one of the options.',
  'apply.error.too_many': 'Choose fewer of the options.',
  'apply.error.not_a_phone':
    'Enter a phone number of the chosen country, using digits, without the calling code.',
  'apply.error.not_an_email': 'Enter a whole email address, without spaces.',
  'apply.error.same_phone': 'Give a number different from your own phone number.',
  'apply.error.wrong_type': 'This answer could not be read. Fill in the field again.',
  'apply.error.unknown_field': 'This form has changed. Reload the page and try again.',
  'apply.status.draft': 'Draft, not sent',
  'apply.status.submitted': 'Sent',
  'apply.status.in_review': 'Being reviewed',
  'apply.status.accepted': 'Accepted',
  'apply.status.waitlisted': 'On the waiting list',
  'apply.status.declined': 'Not accepted this time',
  'apply.status.withdrawn': 'Withdrawn',
  'apply.given.pastor':
    "Your pastor's details were given on {date}. They are not shown again; type them all again only to replace them.",
  'apply.given.guardian':
    "Your parent or guardian's details were given on {date}. They are not shown again; type them all again only to replace them.",
  'apply.given.on': 'Given on {date}',

  // Drafts for the legal review (I-09; docs/slices/P1-12.md, decision 18 and Open 4): the words of the
  // applicant's photograph and newsletter consents and of the guardian's four consents. Each promises only
  // what the plan holds (04 §4.2 and §4.3, D-19, COM-04, CHT-05). A consent names its text by the hash of
  // these words in the language shown, so a change of words is a new version.
  'consent.photo.text':
    'I agree that photographs and recordings in which I appear, taken during the mission, may be published by the organisation on its website and in its communications. If I withdraw this consent, the withdrawal applies to what is published from then on.',
  'consent.newsletter.text':
    'I would like to receive news of future seasons and events by email. Every message has a link to unsubscribe at once.',
  'consent.guardian_processing.text':
    'As the parent or legal guardian of the young person named above, I agree that the organisation may process their personal data for this application and for the mission, including details of their health, which are stored encrypted.',
  'consent.guardian_rules.text':
    'I have read the participation rules of the mission and agree that the young person named above takes part under them.',
  'consent.guardian_photo.text':
    'I agree that photographs and recordings in which the young person named above appears, taken during the mission, may be published by the organisation on its website and in its communications.',
  'consent.guardian_chat.text':
    "I agree that the young person named above may use the mission's chat. A conversation between two people in which one of them is under 18 is supervised, and the screen says so.",

  // The session of `app` (docs/slices/P0-02c.md, part 2): the bar of its pages, the account page, the start
  // of the administration, and the page that refuses an account the deployment does not list (decision 32).
  'account.signedInAs': 'Signed in as',
  'account.signOut': 'Sign out',
  'account.title': 'Your account',
  'account.text': 'This is the account you signed in with.',
  'account.notAdmitted.title': 'This account is not admitted here',
  'account.notAdmitted.text': 'This site admits listed accounts only. No session was opened.',
  'account.notAdmitted.back': 'Go to the home page',
  'admin.title': 'Administration',
  'admin.text': 'The administration panels will appear here.',

  // The guardian's page (docs/slices/P1-12.md, part 2; decisions 22 and 23): the consent asked by the
  // link, its thanks, the page of a link that can no longer be used, the limit's page and the page shown
  // while the service cannot answer. Drawn in the language of the request (ruling 19); the four consents'
  // own words are the `consent.guardian_*.text` keys.
  'guardian.title': 'Consent of a parent or guardian',
  'guardian.intro':
    '{name} has applied to take part in {season}. As {name} is under 18, the application can be accepted only with the consent of a parent or legal guardian.',
  'guardian.who':
    'If you are not a parent or legal guardian of {name}, do not answer on this page.',
  'guardian.processing.title': 'Personal and health details',
  'guardian.rules.title': 'Participation rules',
  'guardian.rules.link': 'Read the participation rules',
  'guardian.photo.title': 'Photographs and recordings',
  'guardian.photo.no':
    'If you choose No, photographs and recordings in which the young person appears are not published.',
  'guardian.chat.title': "The mission's chat",
  'guardian.chat.no': "If you choose No, the mission's chat does not open for the young person.",
  'guardian.agree': 'I agree',
  'guardian.give': 'Give consent',
  'guardian.decline': 'Decline',
  'guardian.declineText':
    'If you do not agree, choose Decline: every answer is then recorded as not given. Without this consent the application cannot be accepted.',
  'guardian.summary': 'Some answers are missing',
  'guardian.again': 'Your answer could not be read. Choose one of the two buttons again.',
  'guardian.error.agree': 'Tick this box to give consent, or choose Decline.',
  'guardian.error.choice': 'Choose yes or no.',
  'guardian.thanks.title': 'Thank you',
  'guardian.thanks.given': 'Your consent for {name} has been recorded.',
  'guardian.thanks.declined': 'Your answer has been recorded: you did not give consent for {name}.',
  'guardian.thanks.close': 'You can close this page.',
  'guardian.gone.title': 'This link can no longer be used',
  'guardian.gone.text':
    'If you still need to answer, ask the person who applied to request a new link for you.',
  'guardian.limit.title': 'Too many attempts',
  'guardian.limit.text': 'Wait a few minutes, then open the link again.',
  'guardian.unavailable.title': 'This page is not available right now',
  'guardian.unavailable.text': 'Please try again later.',

  // The frame of `app`'s pages (docs/slices/P1-12.md, part 2): the skip link, the mark, the language
  // switch and the footer's legal links.
  'app.frame.skip': 'Skip to content',
  'app.frame.home': '{organisation}, home page',
  'app.frame.language': 'Language',
  'app.frame.legal': 'Legal',

  // The footer's social links (docs/slices/P1-15.md, decision 16): the group's title and each network's
  // name, the link's text.
  'footer.social': 'Follow us',
  'footer.instagram': 'Instagram',
  'footer.facebook': 'Facebook',

  // The season editor of `app` (docs/slices/P1-01.md, part 2): the list, a new season, the season's page,
  // its state page and the regions (ruling 24). A key under `season.button.` or `region.button.` is drawn
  // as a button and keeps to 18 characters (ruling 31).
  'season.list.title': 'Seasons',
  'season.list.intro': 'Every season, its state and the state its dates have reached.',
  'season.list.empty': 'There are no seasons yet.',
  'season.list.caption': 'Seasons',
  'season.list.name': 'Season',
  'season.list.state': 'State',
  'season.list.dates': 'Dates',
  'season.list.due': 'By its dates',
  'season.list.featured': 'Home page',
  'season.list.isFeatured': 'Featured',
  'season.list.notFeatured': 'Not featured',
  'season.list.noDates': 'No dates yet',
  'season.list.opens': 'Registration opens {date}',
  'season.list.runs': '{start} to {end}',
  'season.list.regions': 'Regions and countries',
  'season.button.new': 'New season',
  'season.button.feature': 'Feature',
  'season.button.unfeature': 'Stop featuring',
  'season.due.current': 'Where its dates put it',
  'season.due.draft': 'A draft moves only by hand',
  'season.due.final': 'Moves on only by hand',
  'season.due.ahead': 'Its dates give {state}',
  'season.due.pending': 'Moves at the next run of auto-advance.',
  'season.due.off': 'Held: auto-advance is off.',
  'season.due.held': 'Held by:',

  'season.state.draft': 'Draft',
  'season.state.announced': 'Announced',
  'season.state.registration_open': 'Registration open',
  'season.state.preparation': 'Preparation',
  'season.state.in_mission': 'In mission',
  'season.state.thanks': 'Thank you',
  'season.state.archived': 'Archived',

  'season.new.title': 'New season',
  'season.new.intro':
    'A new season starts as a draft: nothing of it is public until it is announced.',
  'season.button.create': 'Create season',
  'season.button.save': 'Save season',

  'season.page.title': 'Season: {name}',
  'season.page.back': 'All seasons',
  'season.page.inState': 'State: {state}',
  'season.page.toState': 'State and history',
  'season.section.identity': 'Name and address',
  'season.section.dates': 'Dates and hour',
  'season.section.training': 'Training',
  'season.section.advance': 'Auto-advance',
  'season.section.costs': 'Costs by region',
  'season.section.contacts': 'Contacts by region',
  'season.section.words': 'Words of each state',
  'season.section.hero': 'Hero picture',

  'season.field.slug': 'Address name',
  'season.field.name': 'Name',
  'season.field.kind': 'Type',
  'season.field.time_zone': 'Time zone',
  'season.field.registration_opens_on': 'Registration opens',
  'season.field.registration_closes_on': 'Registration closes',
  'season.field.training_day': 'Training day',
  'season.field.starts_on': 'Mission starts',
  'season.field.ends_on': 'Mission ends',
  'season.field.evaluation_day': 'Evaluation day',
  'season.field.start_hour': 'Start hour',
  'season.field.training_venue': 'Training venue',
  'season.field.training_address': 'Training address',
  'season.field.training_hour': 'Training hour',
  'season.field.auto_advance': 'Auto-advance',
  'season.field.featured': 'Featured',
  'season.field.headline': 'Headline',
  'season.field.sentence': 'Sentence',
  'season.field.amount_minor': 'Amount',
  'season.field.currency': 'Currency',
  'season.field.note': 'Note',
  'season.field.person_id': 'Contact',
  'season.field.region': 'Region',
  'season.field.state': 'State',
  'season.field.hero_asset_id': 'Hero picture',
  'season.field.hero_alt': 'Alternative text',
  'season.field.file': 'Picture file',
  'season.field.key': 'Key',
  'season.field.position': 'Position',
  'season.field.countries': 'Countries',

  'season.hint.slug':
    'Lower-case letters, digits and hyphens. It is part of the address and is fixed once the season leaves draft.',
  'season.hint.slugFixed': 'Fixed since the season left draft.',
  'season.hint.time_zone': 'The dates and hours of the season are read in this time zone.',
  'season.hint.start_hour': 'Left empty, the mission starts at 10:00 in the season’s time zone.',
  'season.hint.amount': 'For example 150 or 150.50. Leave it empty for a cost given by its note.',
  'season.hint.currency': 'Three capital letters, for example EUR.',
  'season.hint.note': 'Shown beside the amount, or alone for a voluntary contribution.',
  'season.hint.sentence': 'Optional.',
  'season.hint.alt': 'Describes the picture for someone who cannot see it.',
  'season.hint.file': 'A JPEG, PNG, WebP or AVIF picture of at most 25 MB.',
  'season.language.en': 'English',
  'season.language.ro': 'Romanian',
  'season.language.es': 'Spanish',
  'season.marker.missing': '{language} missing',

  'season.advance.on': 'On: the season moves forward by itself when its dates arrive.',
  'season.advance.off': 'Off: the season moves only when someone changes its state.',
  'season.button.advanceOn': 'Turn on',
  'season.button.advanceOff': 'Turn off',

  'season.cost.none': 'No cost set.',
  'season.cost.voluntary': 'Voluntary: {note}',
  'season.button.saveCost': 'Save cost',
  'season.button.removeCost': 'Remove cost',

  'season.contact.none': 'No contact chosen.',
  'season.contact.current': 'Contact: {name}',
  'season.contact.choose': 'Choose a person',
  'season.contact.noCandidates': 'No one with a staff role can be chosen for this region.',
  'season.button.saveContact': 'Save contact',
  'season.button.removeContact': 'Remove contact',

  'season.words.intro':
    'What the home page says while the season is in each state. A state without its own words shows the default words.',
  'season.button.saveWords': 'Save words',

  'season.hero.none': 'No picture is set.',
  'season.hero.current': 'The current picture',
  'season.hero.preview': 'A preview of the hero picture',
  'season.hero.decorative': 'Decorative: it needs no alternative text',
  'season.hero.asset.pending': 'Being prepared',
  'season.hero.asset.ready': 'Ready',
  'season.hero.asset.failed': 'Could not be read',
  'season.hero.assetState': 'Picture: {state}',
  'season.hero.uploadTitle': 'Upload a picture',
  'season.hero.uploadDraft': 'The picture becomes the hero as soon as it is uploaded.',
  'season.hero.uploadPublic':
    'The season is public: the uploaded picture is kept aside until you choose to use it.',
  'season.hero.stored': 'The uploaded picture',
  'season.hero.waiting': 'Reload this page in a moment to see whether it is ready.',
  'season.button.saveAlt': 'Save alt text',
  'season.button.removeHero': 'Remove picture',
  'season.button.upload': 'Upload picture',
  'season.button.useHero': 'Use this picture',

  'season.statePage.title': 'State of {name}',
  'season.statePage.current': 'Current state: {state}',
  'season.statePage.back': 'Back to the season',
  'season.statePage.next': 'Next state',
  'season.statePage.none': 'An archived season moves no further.',
  'season.statePage.blocked': 'This change waits until the blocking items are resolved.',
  'season.statePage.ready': 'Nothing stands in the way of this change.',
  'season.statePage.blocking': 'Blocking',
  'season.statePage.warnings': 'Warnings',
  'season.statePage.warningsNote': 'You may go on: each warning has a fallback.',
  'season.statePage.changed': 'Warnings of this change',
  'season.statePage.history': 'History',
  'season.statePage.noHistory': 'The state has not changed yet.',
  'season.statePage.from': 'From',
  'season.statePage.to': 'To',
  'season.statePage.by': 'By',
  'season.statePage.when': 'When',
  'season.statePage.person': 'A person',
  'season.statePage.automatic': 'Automatic',
  'season.button.announced': 'Announce',
  'season.button.registration_open': 'Open registration',
  'season.button.preparation': 'Close registration',
  'season.button.in_mission': 'Start the mission',
  'season.button.thanks': 'Move to thank-you',
  'season.button.archived': 'Archive',

  'season.item.date_missing': 'A date is missing.',
  'season.item.form_unpublished': 'No application form is published.',
  'season.item.form_sensitive_file': 'The application form asks for a file in a sensitive field.',
  'season.item.privacy_unpublished': 'The privacy page is not published.',
  'season.item.name_untranslated': 'The name is not translated.',
  'season.item.words_missing': 'The state has no English headline of its own.',
  'season.item.words_untranslated': 'The words of the state are not translated.',
  'season.item.cost_missing': 'A region has no cost.',
  'season.item.contact_missing': 'A region has no contact.',
  'season.item.training_missing': 'A detail of the training is missing.',
  'season.item.evaluation_missing': 'The evaluation day is missing.',
  'season.item.start_hour_default': 'No start hour: the mission starts at 10:00.',
  'season.item.hero_missing': 'No hero picture is set.',
  'season.item.hero_not_ready': 'The hero picture is not ready.',
  'season.item.form_untranslated': 'The application form is not translated.',
  'season.item.block_untranslated': 'A block of a page is not translated.',
  'season.item.variable_unknown': 'A page names a variable that does not exist.',
  'season.item.variable_unresolved': 'A page names a variable this season gives no value.',
  'season.item.resource_untagged': 'A resource belongs to no season.',
  'season.item.other': 'An item of the readiness check: {code}.',
  'season.itemPart.field': 'Field',
  'season.itemPart.page': 'Page',
  'season.itemPart.block': 'Block',
  'season.itemPart.locale': 'Language',
  'season.itemPart.region': 'Region',
  'season.itemPart.variable': 'Variable',
  'season.itemPart.resource': 'Resource',
  'season.itemPart.question': 'Question',

  'season.done.create': 'The season was created.',
  'season.done.save': 'The season was saved.',
  'season.done.cost.set': 'The cost was saved.',
  'season.done.cost.remove': 'The cost was removed.',
  'season.done.contact.set': 'The contact was saved.',
  'season.done.contact.remove': 'The contact was removed.',
  'season.done.words.set': 'The words were saved.',
  'season.done.hero.alt': 'The alternative text was saved.',
  'season.done.hero.remove': 'The hero picture was removed.',
  'season.done.hero.upload': 'The picture was uploaded and set as the hero.',
  'season.done.hero.stored':
    'The picture was uploaded. It is used once it is ready and you choose it.',
  'season.done.hero.use': 'The picture is now the hero.',
  'season.done.auto_advance': 'Auto-advance was switched.',
  'season.done.state': 'The state was changed.',
  'season.done.feature': 'The home page’s season was changed.',
  'season.done.region.save': 'The region was saved.',

  'season.error.type': 'That file is not a picture this site takes.',
  'season.error.not_ready': 'The picture is not ready yet. Try again in a moment.',
  'season.error.not_found': 'That season or picture no longer exists.',
  'season.error.failed': 'The picture could not be read. Try another file.',
  'season.error.stale':
    'Someone else changed this season in the meantime. Here it is as it is now: make your change again.',
  'season.error.not_allowed': 'You may not make this change.',
  'season.error.invalid': 'That change could not be made: a value is not one this season takes.',

  'season.refused.invalid': 'Some fields need attention.',
  'season.refused.form': 'The form could not be read. Try again.',
  'season.refused.not_ready': 'A blocking item stands, so the change was not made.',
  'season.refused.missing': 'There is no such season.',
  'season.fault.blank': 'Fill this in.',
  'season.fault.too_long': 'This is too long.',
  'season.fault.format': 'This is not in the expected form.',
  'season.fault.order': 'This date is out of order with the others.',
  'season.fault.unknown': 'This is not a value the site knows.',
  'season.fault.repeated': 'A value is given twice.',
  'season.fault.markup': 'Remove the angle brackets: text that looks like markup is not taken.',
  'season.fault.control_character':
    'Remove the character that cannot be kept here, such as a line break in a one-line field.',
  'season.fault.candidate': 'This person cannot be chosen for the region.',
  'season.fault.invalid': 'Check this field.',
  'season.fault.taken':
    'Another region has this key. Choose another, or change that region in its own form.',

  'region.title': 'Regions',
  'region.intro':
    'The regions in their order. A season has a cost and a contact for each, and a visitor’s country tells the site which region is theirs.',
  'region.empty': 'There are no regions yet.',
  'region.add': 'Add a region',
  'region.edit': 'Region {key}',
  'region.key': 'Key',
  'region.keyHint':
    'Lower-case letters, digits and hyphens, starting with a letter. Fixed once saved.',
  'region.name': 'Name',
  'region.position': 'Position',
  'region.positionHint': 'A smaller number comes first.',
  'region.countries': 'Countries',
  'region.countriesHint':
    'Two-letter codes separated by spaces, for example RO MD. A country named here moves to this region; to take one out, name it in another region.',
  'region.noCountries': 'No countries.',
  'region.button.save': 'Save region',
  'season.fault.both':
    'Untick the box or clear the alternative text: a picture is either decorative or described.',
  'season.field.decorative': 'Decorative',
  'season.section.season': 'Name, dates and training',
  // docs/slices/P1-04.md, part 2: the page editor, its list and its actions.
  'content.language.en': 'English',
  'content.language.ro': 'Romanian',
  'content.language.es': 'Spanish',
  'content.marker.missing': '{language} missing',

  'content.page.home': 'Home',
  'content.page.about': 'About',
  'content.page.mission': 'Mission',
  'content.page.resources': 'Resources',
  'content.page.rules': 'Rules',
  'content.page.calendar': 'Calendar',
  'content.page.get-involved': 'Get involved',
  'content.page.contact': 'Contact',
  'content.page.privacy': 'Privacy',
  'content.page.terms': 'Terms',

  'content.type.hero': 'Hero',
  'content.type.facts': 'Facts',
  'content.type.story': 'Story',
  'content.type.numbers': 'Numbers',
  'content.type.steps': 'Steps',
  'content.type.donate': 'Give',
  'content.type.questions': 'Questions',
  'content.type.call_to_action': 'Call to action',
  'content.type.rich_text': 'Rich text',
  'content.type.people': 'People',
  'content.type.rule_cards': 'Rule cards',
  'content.type.unknown': 'Unknown type',

  'content.list.title': 'Pages',
  'content.list.intro':
    'The pages of the public site. Open a page to change its draft, preview it and publish it.',
  'content.list.caption': 'Pages, their current revision, their draft and missing translations',
  'content.list.page': 'Page',
  'content.list.current': 'Current revision',
  'content.list.draft': 'Draft',
  'content.list.missing': 'Missing translations',
  'content.list.revision': 'Revision {number}, published {time}',
  'content.list.notPublished': 'Not published',
  'content.list.hasDraft': 'Saved {time}',
  'content.list.noDraft': 'No draft',
  'content.list.missingCounts': 'Romanian {ro}, Spanish {es}',
  'content.list.noneMissing': 'None',

  'content.editor.title': '{page}: page editor',
  'content.editor.back': 'All pages',
  'content.editor.history': 'History',
  'content.editor.current': 'Current revision: {number}, published {time}.',
  'content.editor.notPublished': 'This page is not published yet.',
  'content.editor.noDraftTitle': 'No draft',
  'content.editor.noDraft':
    'To change this page, open a draft. It starts from the current revision, and the site shows the current revision until the draft is published.',
  'content.editor.draftTitle': 'Draft',
  'content.editor.draft': 'Saved {time}.',
  'content.editor.missing': 'Missing translations: Romanian {ro}, Spanish {es}.',
  'content.editor.noneMissing': 'No translation is missing.',
  'content.editor.previews': 'Previews of the draft',
  'content.editor.preview': 'Preview in {language}',
  'content.editor.publishHint':
    'Publishing makes the draft the page the site shows. A missing Romanian or Spanish text does not stop it: the English text is shown in its place.',
  'content.editor.blocks': 'Blocks',
  'content.editor.empty': 'The draft has no blocks yet.',
  'content.editor.full': 'The page holds {max} blocks, the most it may.',

  'content.block.heading': '{type}, block {place}',
  'content.add.first': 'Block to add at the start',
  'content.add.after': 'Block to add after this one',

  'content.field.headline': 'Headline',
  'content.field.sentence': 'Sentence',
  'content.field.picture': 'Picture',
  'content.field.link': 'Link',
  'content.field.heading': 'Heading',
  'content.field.label': 'Label',
  'content.field.value': 'Value',
  'content.field.words': 'Words',
  'content.field.figure': 'Figure',
  'content.field.text': 'Text',
  'content.field.question': 'Question',
  'content.field.answer': 'Answer',
  'content.field.line': 'Line',
  'content.field.action': 'Action',
  'content.field.actionKind': 'What the button does',
  'content.field.body': 'Text',
  'content.field.name': 'Name',
  'content.field.role': 'Role',
  'content.field.region': 'Region',
  'content.field.title': 'Title',
  'content.field.tone': 'Kind of card',
  'content.field.facts': 'Facts',
  'content.field.scenes': 'Scenes',
  'content.field.figures': 'Figures',
  'content.field.steps': 'Steps',
  'content.field.questions': 'Questions',
  'content.field.people': 'People',
  'content.field.cards': 'Cards',
  'content.field.items': 'Items',
  'content.field.alt': 'Alternative text',
  'content.field.href': 'Address',

  'content.item.fact': 'Fact {number}',
  'content.item.scene': 'Scene {number}',
  'content.item.figure': 'Figure {number}',
  'content.item.step': 'Step {number}',
  'content.item.question': 'Question {number}',
  'content.item.person': 'Person {number}',
  'content.item.card': 'Card {number}',
  'content.item.rule': 'Item {number}',
  'content.item.new': '{item}, new',
  'content.item.remove': 'Remove this one when the block is saved',

  'content.tone.do': 'Permitted',
  'content.tone.dont': 'Not permitted',
  'content.tone.bring': 'To bring',
  'content.tone.note': 'Note',

  'content.action.apply': 'Apply',
  'content.action.donate': 'Give',
  'content.action.link': 'A link',

  'content.hint.limit': 'At most {max} characters in each language.',
  'content.hint.plain': 'At most {max} characters, written once for every language.',
  'content.hint.required': 'English is needed to publish.',
  'content.hint.richText':
    'Leave a blank line between paragraphs. A line starting ## or ### is a heading, - an item of a list, 1. an item of a numbered list. Write **strong**, _emphasis_ and [text](address).',
  'content.hint.figure': 'A whole number, written in digits. A figure of 0 is not shown.',
  'content.hint.count': 'From {min} to {max} to publish.',
  'content.hint.newItem':
    'Filled in, this is added when the block is saved; left empty, it is not.',
  'content.hint.link': 'Fill in the label and the address, or leave both empty for no link.',
  'content.hint.href':
    'An address starting with https://, or a path of this site starting with /, such as /about.',
  'content.hint.action': 'The label and the address are used when the button is a link.',
  'content.hint.alt':
    'What the picture shows, for a reader who cannot see it. At most {max} characters in each language; English is needed to publish unless the picture is decorative.',
  'content.hint.decorative':
    'Tick when the picture adds nothing to the words around it, and leave its alternative text empty.',
  'content.hint.file':
    'A JPEG, PNG, WebP or AVIF picture. It is added to the draft when it is uploaded.',
  'content.hint.replace': 'A new picture replaces this one in the draft.',
  'content.hint.uploadLater': 'Save the block first; its picture can then be uploaded.',

  'content.picture.none': 'No picture yet.',
  'content.picture.processing': 'Being prepared',
  'content.picture.failedTag': 'Failed',
  'content.picture.failed': 'The picture could not be read. Upload another file.',
  'content.picture.preview': 'Preview of the picture',
  'content.picture.decorative': 'Decorative',
  'content.picture.remove': 'Remove the picture when the block is saved',
  'content.picture.file': 'Picture file',

  'content.left.notCarried':
    'These blocks of the revision no longer pass, and the draft does not hold them:',
  'content.left.leftOut':
    'These stored blocks of the draft no longer pass and are left out. Saving any block drops them, and the draft can then be published:',
  'content.left.block': '{type} ({key})',
  'content.left.noKey': 'no key',

  'content.confirm.discard':
    'Discard the draft? Its changes are lost, and the site keeps showing the current revision.',
  'content.confirm.restore':
    'Restore revision {number}? It replaces the draft, and the draft’s changes are lost.',
  'content.confirm.keep': 'Keep the draft',

  'content.button.open': 'Edit this page',
  'content.button.save': 'Save block',
  'content.button.add': 'Add block',
  'content.button.up': 'Move up',
  'content.button.down': 'Move down',
  'content.button.remove': 'Remove block',
  'content.button.discard': 'Discard draft',
  'content.button.replace': 'Replace draft',
  'content.button.publish': 'Publish',
  'content.button.upload': 'Upload picture',

  'content.done.open': 'The draft was opened.',
  'content.done.save': 'The block was saved.',
  'content.done.add': 'The block was added.',
  'content.done.move': 'The block was moved.',
  'content.done.remove': 'The block was removed.',
  'content.done.discard': 'The draft was discarded.',
  'content.done.restore': 'The revision was restored into the draft.',
  'content.done.publish': 'The page was published.',

  'content.refused.invalid': 'Some fields need attention.',
  'content.refused.stale':
    'Someone else changed this draft in the meantime. Here it is as it is now: make your change again.',
  'content.refused.no_draft': 'This page has no draft now. Open one to change it.',
  'content.refused.not_a_draft':
    'That revision is published, and a published revision does not change.',
  'content.refused.not_ready':
    'A picture of the draft is not ready yet, so the page was not published. Try again in a moment:',
  'content.refused.not_found': 'There is no such page, block or revision.',
  'content.refused.not_allowed': 'You may not make this change.',
  'content.refused.form': 'The form could not be read. Try again.',
  'content.refused.page': 'The page as a whole:',

  'content.fault.blank': 'Fill this in.',
  'content.fault.too_long': 'This is too long.',
  'content.fault.too_few': 'This list needs more items to be published.',
  'content.fault.too_many': 'This list holds too many items.',
  'content.fault.markup': 'Remove the angle brackets: text that looks like markup is not taken.',
  'content.fault.control_character':
    'Remove the character that cannot be kept here, such as a line break in a one-line field.',
  'content.fault.link':
    'Use an address starting with https://, or a path of this site starting with /.',
  'content.fault.type': 'This is not a value this block takes.',
  'content.fault.duplicate_key': 'Two blocks or items have the same key.',
  'content.fault.position': 'A hero can only be the first block of a page.',
  'content.fault.too_large': 'The page is too large. Shorten a text or remove a block.',
  'content.fault.not_ready': 'The picture is not ready yet.',
  'content.fault.format': 'This is not in the expected form.',
  'content.fault.both':
    'Untick the box or clear the alternative text: a picture is either decorative or described.',
  'content.fault.invalid': 'Check this field.',
  // docs/slices/P1-04.md, part 2: the preview, the history and the upload's answers.
  'content.done.upload': 'The picture was uploaded. It shows as being prepared until it is ready.',
  'content.error.type': 'That file is not a picture this site takes. Choose another file.',
  'content.error.stale':
    'Someone else changed this draft since you opened it, so the picture was not kept. Upload it again on the draft as it is now.',
  'content.error.no_draft':
    'This page has no draft now, so the picture was not kept. Open one, then upload it.',
  'content.error.not_found':
    'That block or picture is no longer in the draft, so the picture was not kept.',
  'content.error.failed': 'The picture could not be stored. Try again.',

  'content.back.editor': 'Back to the editor',

  'content.preview.title': 'Preview: {page}',
  'content.preview.tag': 'Preview',
  'content.preview.draft': 'Draft, saved {time}.',
  'content.preview.revision': 'Revision {number}, published {time}.',
  'content.preview.language': 'Language: {language}.',
  'content.preview.languages': 'This preview in each language',
  'content.preview.draftNote':
    'The draft is drawn as it is saved: a text not written yet and a picture still being prepared are not shown.',
  'content.preview.leftOut':
    'These blocks are left out of the preview, as the public site would leave them out:',
  'content.preview.empty': 'There is nothing to show on this page yet.',

  'content.history.title': '{page}: history',
  'content.history.intro':
    'Every published revision of this page, newest first. Restoring a revision copies its blocks into the draft, which is then published like any draft. Times are in UTC.',
  'content.history.restoreHint': 'Restoring a revision opens a draft with its blocks.',
  'content.history.restoreAsks':
    'This page has a draft: the editor asks before a restored revision replaces it.',
  'content.history.none': 'This page has not been published yet, so it has no revisions.',
  'content.history.caption': 'Published revisions of the page, newest first',
  'content.history.revision': 'Revision',
  'content.history.published': 'Published',
  'content.history.actions': 'Actions',
  'content.history.number': 'Revision {number}',
  'content.history.currentNumber': 'Revision {number} (current)',
  'content.history.preview': 'Preview',
  'content.button.restore': 'Restore',

  // P1-02 part 2: activation (docs/slices/P1-02.md, rulings 13, 16 and 26): the second-factor page, and
  // `/auth/failed`, the page a sign-in or a step-up that did not complete lands on. A role is named by
  // `roles.role.<key>`. `account.secondFactor.failed.signIn` is drawn as a button.
  'account.secondFactor.title': 'Second sign-in step',
  'account.secondFactor.back': 'Back to your account',
  'account.secondFactor.why.title': 'Why it is asked',
  'account.secondFactor.why.text':
    'A staff role opens personal details of applicants and missionaries. To use one, you sign in with a second step besides your password: a code from an authenticator app, or a passkey.',
  'account.secondFactor.why.how':
    'Signing in again asks you for that step. If your account has none yet, the sign-in page lets you add one first, and then brings you back here.',
  'account.secondFactor.action': 'Sign in again',
  'account.secondFactor.actionHint':
    'Your roles that wait for it become active when you come back.',
  'account.secondFactor.done': 'You signed in with a second step.',
  'account.secondFactor.enrolled': 'Your account has a second sign-in step.',
  'account.secondFactor.activated.title': 'Roles now active',
  'account.secondFactor.activated.text':
    'These roles were waiting for a second sign-in step. They are active now:',
  'account.secondFactor.waiting.title': 'Roles waiting',
  'account.secondFactor.waiting.text': 'These roles wait until you sign in with a second step:',
  'account.secondFactor.none': 'No role of yours is waiting for a second sign-in step.',
  'account.secondFactor.unknown':
    'The sign-in service could not be asked whether your account has a second step. Try again in a few minutes.',
  'account.secondFactor.item': '{role}, {scope}',
  'account.secondFactor.scope.org': 'for the organisation',
  'account.secondFactor.scope.season': 'for the season {name}',
  'account.secondFactor.scope.region': 'for the region {name}',
  'account.secondFactor.failed.title': 'The sign-in did not finish',
  'account.secondFactor.failed.text': 'The sign-in ended before you were signed in.',
  'account.secondFactor.failed.staff':
    'Staff roles need a second sign-in step besides your password. If the sign-in asked you for one, sign in again and complete that step.',
  'account.secondFactor.failed.signIn': 'Sign in again',
  'account.secondFactor.failed.link': 'About the second sign-in step',

  // P1-02 part 2: the roles screen (docs/slices/P1-02.md, rulings 15 and 17 to 22): the organisation's
  // screen and a season's, the grant form, the list of assignments, the step-up's sentence, and one
  // sentence for each refusal and each fault. No text names the email a granter typed. A key under
  // `roles.button.` is drawn as a button and keeps to 18 characters (ruling 22).
  'roles.title': 'Roles',
  'roles.intro':
    'Who holds which role in the organisation, its regions and its seasons. Roles of a season are changed on that season’s roles screen.',
  'roles.seasonTitle': 'Roles: {season}',
  'roles.seasonIntro': 'Who holds which role in this season.',
  'roles.seasonMissing': 'Season not found',
  'roles.seasonMissingText': 'There is no season at this address.',
  'roles.back.season': 'Back to the season',
  'roles.grant.title': 'Grant a role',
  'roles.grant.intro':
    'The person must have signed in here once. A staff role waits until their account has a second sign-in step; they are told by email.',
  'roles.grant.none': 'There is no role you can grant here.',
  'roles.stepUp.text':
    'To grant, change or revoke a role, confirm it is you with your second sign-in step. The confirmation lasts 15 minutes.',
  'roles.stepUp.link': 'Confirm it is you',
  'roles.field.email': 'Email',
  'roles.field.emailHint': 'The address the person signs in with. It is not kept by this screen.',
  'roles.field.role': 'Role',
  'roles.field.chooseRole': 'Choose a role',
  'roles.field.scope': 'Where',
  'roles.field.scopeHint': 'The place the role is held in.',
  'roles.field.end': 'Last day (optional)',
  'roles.field.endHint': 'The role ends when this day is over ({zone}). Leave it empty for no end.',
  'roles.field.endChangeHint':
    'The role ends when this day is over ({zone}). Empty it to take the end away.',
  'roles.field.reason': 'Reason (optional)',
  'roles.field.reasonHint': 'One line, kept with the role and shown in its history.',
  'roles.button.grant': 'Grant role',
  'roles.button.end': 'Save last day',
  'roles.button.revoke': 'Revoke role',
  'roles.revoke.hint': 'Revoking ends the role now. It stays in the history.',
  'roles.list.title': 'Current roles',
  'roles.list.allTitle': 'All roles, with history',
  'roles.list.showAll': 'Show the history',
  'roles.list.showStanding': 'Show current roles only',
  'roles.list.empty': 'Nobody holds a role here.',
  'roles.list.since': 'Since',
  'roles.list.end': 'End',
  'roles.list.noEnd': 'No end',
  'roles.list.lastDay': 'After {day} ({zone})',
  'roles.list.endsAt': '{time} ({zone})',
  'roles.list.grantedBy': 'Granted by',
  'roles.list.reason': 'Reason',
  'roles.list.revoked': 'Revoked',
  'roles.list.revokedBy': 'By {name}, {time} ({zone})',
  'roles.list.toSeason': 'Change it on the roles screen of {season}',
  'roles.list.toSeasonUnnamed': 'Change it on the roles screen of its season',
  'roles.state.active': 'Active',
  'roles.state.waiting': 'Waiting for a second sign-in step',
  'roles.state.revoked': 'Revoked',
  'roles.state.ended': 'Ended',
  'roles.person.unknown': 'Someone you cannot see',
  'roles.person.system': 'The platform',
  'roles.scope.org': 'Whole organisation',
  'roles.scope.season': 'Season: {name}',
  'roles.scope.region': 'Region: {name}',
  'roles.scope.unknown': 'A place you cannot see',
  'roles.role.system_admin': 'System Admin',
  'roles.role.director': 'Director',
  'roles.role.coordinator': 'Coordinator',
  'roles.role.treasurer': 'Treasurer',
  'roles.role.regional_coordinator': 'Regional Coordinator',
  'roles.role.editor': 'Editor',
  'roles.role.team_leader': 'Team Leader',
  'roles.role.assistant_leader': 'Assistant Leader',
  'roles.role.missionary': 'Missionary',
  'roles.role.alumni': 'Alumni',
  'roles.role.applicant': 'Applicant',
  'roles.done.grant': 'The role was granted and is active.',
  'roles.done.grantWaiting':
    'The role was granted. It waits until the person adds a second sign-in step, and they have been sent an email about it.',
  'roles.done.grantUnsent':
    'The role was granted. It waits until the person adds a second sign-in step, but the email about it could not be sent: tell them yourself.',
  'roles.done.end': 'The end of the role was saved.',
  'roles.done.revoke': 'The role was revoked. It stays in the history.',
  'roles.refused.invalid': 'Nothing was changed. Check the fields below.',
  'roles.refused.form': 'The form could not be read. Nothing was changed. Please try again.',
  'roles.refused.notFound': 'This role is not on this screen. Nothing was changed.',
  'roles.refused.alreadyHeld':
    'This person already holds this role here, or it waits for them. To make it last longer, change its end.',
  'roles.refused.lastSystemAdmin':
    'At least one System Admin without an end must remain. Nothing was changed.',
  'roles.refused.ended':
    'This role has ended or was revoked, and does not change. To give it again, grant it as a new role.',
  'roles.refused.self': 'Nobody grants, changes or revokes a role of their own.',
  'roles.refused.automatic': 'This role follows from something else and is never granted by hand.',
  'roles.refused.notInTable': 'Your roles do not let you grant, change or revoke this role here.',
  'roles.refused.scopeNotStored': 'Roles cannot be granted in this kind of place yet.',
  'roles.refused.secondFactor':
    'This needs a session with a second sign-in step. Sign in again with it, then try again.',
  'roles.fault.email': 'Type an email address.',
  'roles.fault.notFound': 'No single account uses this email. Check the address with the person.',
  'roles.fault.personUnknown':
    'This account has never signed in here. Ask the person to sign in once, then grant the role.',
  'roles.fault.role': 'Choose one of the roles listed.',
  'roles.fault.scope': 'Choose a place this role can be held in.',
  'roles.fault.day': 'Write the day as a date.',
  'roles.fault.end': 'Choose a day that is not over yet.',
  'roles.fault.reason': 'Keep the reason to one line of at most 500 characters.',
  // docs/slices/P1-08.md, part 2: the administration of the resources.
  'resources.admin.language.en': 'English',
  'resources.admin.language.ro': 'Romanian',
  'resources.admin.language.es': 'Spanish',
  'resources.admin.marker.missing': '{language} missing',
  'resources.admin.fault.invalid': 'Check this field.',

  'resources.admin.list.title': 'Resources',
  'resources.admin.list.intro':
    'The lessons, songs, planning documents and games of the public site. Open a resource to change it and publish it.',
  'resources.admin.list.empty': 'There are no resources yet. Create the first one.',
  'resources.admin.list.nothing': 'No resource matches these filters.',
  'resources.admin.list.noMoves':
    'To change the order, show all seasons, published or not: a resource moves among all those of its type.',
  'resources.admin.list.resource': 'Resource',
  'resources.admin.list.languages': 'Languages',
  'resources.admin.list.noItem': 'None yet',
  'resources.admin.list.order': 'Order',
  'resources.admin.filter.name': 'Filter the resources',
  'resources.admin.filter.season': 'Season',
  'resources.admin.filter.published': 'State',
  'resources.admin.filter.either': 'Published or not',
  'resources.admin.filter.clear': 'Show every resource',
  'resources.admin.season.none': 'No season',
  'resources.admin.season.draft': 'not shown until announced',
  'resources.admin.state.published': 'Published',
  'resources.admin.state.unpublished': 'Not published',

  'resources.admin.new.title': 'New resource',
  'resources.admin.new.intro':
    'A new resource is not published. Its files, links and seasons are added on its own page.',
  'resources.admin.page.title': 'Resource: {name}',
  'resources.admin.page.back': 'All resources',
  'resources.admin.page.missing': 'There is no such resource.',

  'resources.admin.kind.choose': 'Choose a type',
  'resources.admin.kind.lesson': 'Lesson',
  'resources.admin.kind.song': 'Song',
  'resources.admin.kind.planning': 'Planning document',
  'resources.admin.kind.game': 'Game',
  'resources.admin.kind.support_letter': 'Support letter',

  'resources.admin.section.publication': 'Publication',
  'resources.admin.section.texts': 'Type, title and description',
  'resources.admin.section.delete': 'Delete this resource',
  'resources.admin.publication.published': 'Published {time}.',
  'resources.admin.publication.unpublished': 'Not published: only the staff see it.',
  'resources.admin.publication.needsItem': 'Add a PDF or a link below, then publish it.',
  'resources.admin.publication.needsSeason':
    'All its seasons are drafts. It can be published once one of them is announced, with another season that is, or with no season.',

  'resources.admin.field.kind': 'Type',
  'resources.admin.field.title': 'Title',
  'resources.admin.field.description': 'Description',
  'resources.admin.field.seasons': 'Seasons',
  'resources.admin.field.items': 'PDFs and links',
  'resources.admin.field.url': 'Link address',
  'resources.admin.field.file': 'PDF file',
  'resources.admin.field.locale': 'Language',
  'resources.admin.field.form': 'Form',

  'resources.admin.hint.kind': 'A resource moved to another type goes last in it.',
  'resources.admin.hint.title': 'At most {max} characters in each language. English is needed.',
  'resources.admin.hint.description':
    'Optional, at most {max} characters in each language. With a description, English is needed.',
  'resources.admin.seasons.legend': 'The seasons this resource belongs to',
  'resources.admin.seasons.empty': 'There are no seasons yet.',
  'resources.admin.hint.seasons':
    'The public page lists the resource under each of them. With no season, it is listed under all seasons only.',
  'resources.admin.hint.items':
    'One item for each language: a PDF or a link. A resource needs at least one to be published.',
  'resources.admin.hint.url':
    'An address starting with https://, or a path of the public site starting with /.',
  'resources.admin.hint.file': 'A PDF of at most 20 MB.',
  'resources.admin.hint.replacePdf':
    'A PDF of at most 20 MB. It takes the place of the PDF above, which is deleted.',
  'resources.admin.hint.replaceLink':
    'A PDF of at most 20 MB. It takes the place of the link above.',
  'resources.admin.hint.unpublish':
    'Withdrawing takes the resource and its PDFs off the public site. It can be published again.',
  'resources.admin.hint.delete':
    'The resource, its texts and its PDFs are deleted for good. You are asked once more first.',
  'resources.admin.item.none': 'No PDF and no link yet.',
  'resources.admin.item.last':
    'The only item of a published resource stays. To remove it, withdraw the resource or add another language first.',

  'resources.admin.confirm.removePdf':
    'Remove the PDF in {language}? The file is deleted for good.',
  'resources.admin.confirm.delete':
    'Delete “{name}”? Its texts, links and PDFs are deleted for good.',
  'resources.admin.confirm.keepPdf': 'Keep the PDF',
  'resources.admin.confirm.keepResource': 'Keep the resource',

  'resources.admin.button.new': 'New resource',
  'resources.admin.button.create': 'Create',
  'resources.admin.button.filter': 'Apply filters',
  'resources.admin.button.up': 'Move up',
  'resources.admin.button.down': 'Move down',
  'resources.admin.button.save': 'Save texts',
  'resources.admin.button.seasons': 'Save seasons',
  'resources.admin.button.link': 'Save link',
  'resources.admin.button.upload': 'Upload PDF',
  'resources.admin.button.removePdf': 'Remove PDF',
  'resources.admin.button.removeLink': 'Remove link',
  'resources.admin.button.publish': 'Publish',
  'resources.admin.button.unpublish': 'Withdraw',
  'resources.admin.button.delete': 'Delete resource',

  'resources.admin.done.create': 'The resource was created.',
  'resources.admin.done.move': 'The resource was moved.',
  'resources.admin.done.save': 'The type, title and description were saved.',
  'resources.admin.done.seasons': 'The seasons were saved.',
  'resources.admin.done.link.set': 'The link was saved.',
  'resources.admin.done.upload': 'The PDF was uploaded.',
  'resources.admin.done.item.remove': 'The item was removed.',
  'resources.admin.done.publish': 'The resource was published.',
  'resources.admin.done.unpublish': 'The resource was withdrawn from the public site.',
  'resources.admin.done.delete': 'The resource was deleted.',

  'resources.admin.error.type': 'That file is not a PDF. Choose another file.',
  'resources.admin.error.stale':
    'Someone else changed this resource since you opened it, so the PDF was not kept. Upload it again on the resource as it is now.',
  'resources.admin.error.not_found':
    'There is no such resource or language, so the PDF was not kept.',
  'resources.admin.error.failed': 'The PDF could not be stored. Try again.',

  'resources.admin.refused.invalid': 'Nothing was changed. These need attention:',
  'resources.admin.refused.stale':
    'Someone else changed this resource in the meantime. Here it is as it is now: make your change again.',
  'resources.admin.refused.not_ready':
    'A PDF of this resource is not ready, so nothing was changed. Try again in a moment, or upload the PDF again.',
  'resources.admin.refused.not_visible':
    'Nothing was changed: a published resource needs a season that has been announced, or no season at all. Change its seasons, or wait until one is announced.',
  'resources.admin.refused.published':
    'A published resource is not deleted. Withdraw it first, then delete it.',
  'resources.admin.refused.not_found': 'There is no such resource or item. Nothing was changed.',
  'resources.admin.refused.not_allowed': 'You may not make this change.',
  'resources.admin.refused.form': 'The form could not be read. Nothing was changed. Try again.',

  'resources.admin.fault.blank': 'Fill this in.',
  'resources.admin.fault.too_long': 'This is too long.',
  'resources.admin.fault.format': 'This is not in the expected form.',
  'resources.admin.fault.unknown': 'Choose one of the types listed.',
  'resources.admin.fault.too_many': 'A resource belongs to at most 20 seasons.',
  'resources.admin.fault.repeated': 'A season is given twice.',
  'resources.admin.fault.markup':
    'Remove the angle brackets: text that looks like markup is not taken.',
  'resources.admin.fault.control_character': 'Remove the character that cannot be kept here.',
  'resources.admin.fault.link':
    'Use an address starting with https://, or a path of the public site starting with /.',
  'resources.admin.fault.pdf': 'Remove the PDF of this language before you save a link in it.',
  'resources.admin.fault.items':
    'A resource needs at least one PDF or link to be published. Add one first.',
  // docs/slices/P1-09.md, part 2: the inbox.
  'inbox.language.en': 'English',
  'inbox.language.ro': 'Romanian',
  'inbox.language.es': 'Spanish',
  'inbox.marker.missing': '{language} missing',
  'inbox.fault.invalid': 'Check this field.',
  'inbox.title': 'Inbox',
  'inbox.intro':
    'Messages from the contact form and proposals of a place for a mission, the newest first.',
  'inbox.toRoutes': 'Who receives the messages',
  'inbox.back': 'Back to the inbox',
  'inbox.person.former': 'Former member of staff',
  'inbox.person.nobody': 'Nobody',
  'inbox.kind.message': 'Message',
  'inbox.kind.location': 'Location proposal',
  'inbox.status.new': 'New',
  'inbox.status.open': 'Open',
  'inbox.status.closed': 'Closed',
  'inbox.status.spam': 'Spam',
  'inbox.filter.title': 'Filters',
  'inbox.filter.status': 'State',
  'inbox.filter.kind': 'Type',
  'inbox.filter.assignee': 'Assigned to',
  'inbox.filter.any': 'Any',
  'inbox.filter.anyone': 'Anyone or nobody',
  'inbox.filter.me': 'Me',
  'inbox.filter.spam': 'Show only messages marked as spam',
  'inbox.filter.clear': 'Show all messages',
  'inbox.button.filter': 'Apply filters',
  'inbox.list.caption': 'Messages {from} to {to} of {total}',
  'inbox.list.sender': 'From',
  'inbox.list.message': 'Excerpt',
  'inbox.list.addressed': 'Addressed to',
  'inbox.list.status': 'State',
  'inbox.list.assignee': 'Assigned to',
  'inbox.list.replies': 'Replies',
  'inbox.list.received': 'Received',
  'inbox.list.pages': 'Pages of the inbox',
  'inbox.list.next': 'Older messages',
  'inbox.list.previous': 'Newer messages',
  'inbox.empty.title': 'The inbox holds nothing yet',
  'inbox.empty.text':
    'What a visitor sends through the contact form or the form that proposes a location arrives here.',
  'inbox.empty.filteredTitle': 'Nothing matches',
  'inbox.empty.filteredText':
    'No message matches these filters, or this page of the list is empty.',
  // The page of one message.
  'inbox.message.title': 'Message from {name}',
  'inbox.message.titleLocation': 'Proposal from {name}',
  'inbox.message.assigned': 'Assigned to {name}.',
  'inbox.message.assignedFormer': 'Assigned to a former member of staff.',
  'inbox.message.unassigned': 'Assigned to nobody.',
  'inbox.message.sent': 'What was sent',
  'inbox.message.name': 'Name',
  'inbox.message.email': 'Email address',
  'inbox.message.phone': 'Phone number',
  'inbox.message.kind': 'Type',
  'inbox.message.route': 'Sent to',
  'inbox.message.language': 'Language',
  'inbox.message.received': 'Received',
  'inbox.message.updated': 'Last change',
  'inbox.message.spam': 'Marked as spam',
  'inbox.message.spamBy': '{name}, {time}',
  'inbox.message.text': 'Text',
  'inbox.thread.title': 'Replies',
  'inbox.thread.empty': 'Nobody has replied yet.',
  'inbox.reply.title': 'Reply',
  'inbox.reply.to': 'The reply goes by email to {email}, in {language}.',
  'inbox.reply.body': 'Your reply',
  'inbox.reply.hint':
    'Leave an empty line between paragraphs: at most 8 paragraphs of 1,000 characters each.',
  'inbox.reply.closed': 'This message is closed. Reopen it to reply.',
  'inbox.reply.spam':
    'This message is marked as spam. Remove the mark and reopen the message to reply.',
  'inbox.reply.unsent': 'Your reply, not sent',
  'inbox.reply.unsentHint': 'Copy the text if you still need it: this page does not keep it.',
  'inbox.handle.title': 'Handle the message',
  'inbox.handle.status': 'State',
  'inbox.handle.assignee': 'Assigned to',
  'inbox.handle.assigneeHint': 'Only those who can already read this message are listed.',
  'inbox.handle.spam': 'Spam',
  'inbox.handle.spamHint': 'Marking a message as spam closes it and takes it off the list.',
  'inbox.handle.notSpamHint': 'Without the mark the message is back on the list, still closed.',
  'inbox.handle.spamFirst': 'Remove the spam mark before you reopen the message.',
  'inbox.button.open': 'Mark as open',
  'inbox.button.close': 'Close message',
  'inbox.button.reopen': 'Reopen message',
  'inbox.button.assign': 'Assign',
  'inbox.button.spam': 'Mark as spam',
  'inbox.button.notSpam': 'Not spam',
  'inbox.button.reply': 'Send reply',
  'inbox.notFound.title': 'There is no such message',
  'inbox.notFound.text': 'The address names no message you can read.',
  'inbox.done.status': 'The state was changed.',
  'inbox.done.assign': 'The assignment was saved.',
  'inbox.done.spam': 'The spam mark was changed.',
  'inbox.done.reply': 'The reply is on its way by email.',
  // The routes of the contact form.
  'inbox.routes.title': 'Who receives the messages',
  'inbox.routes.intro':
    'The choices of the contact form, each with the person or the role its messages are addressed to.',
  'inbox.routes.later':
    'A change counts for the messages that arrive after it. It moves no message already sent.',
  'inbox.routes.builtIn': 'Built in',
  'inbox.routes.builtInHint':
    'This route is part of the platform and stays. With an empty label the site shows its own words.',
  'inbox.routes.key': 'Key',
  'inbox.routes.keyHint':
    'Lower-case letters, digits and underscores, starting with a letter. It does not change later.',
  'inbox.routes.label': 'Label',
  'inbox.routes.addressee': 'Addressed to',
  'inbox.routes.choose': 'Choose a person or a role',
  'inbox.routes.people': 'People',
  'inbox.routes.roles': 'Roles',
  'inbox.routes.lapsed': '{name} can no longer receive messages. Choose someone else.',
  'inbox.routes.lapsedFormer':
    'A former member of staff can no longer receive messages. Choose someone else.',
  'inbox.routes.listed': 'Offered in the contact form',
  'inbox.routes.alwaysListed': 'Always offered: a form with a single choice sends here.',
  'inbox.routes.neverListed':
    'Never offered in the contact form: every location proposal comes here.',
  'inbox.routes.position': 'Position',
  'inbox.routes.positionHint': 'A whole number from 0 to 99. The lowest comes first.',
  'inbox.routes.add': 'Add a route',
  'inbox.routes.confirm': 'Remove the route {name}?',
  'inbox.routes.keep': 'Keep the route',
  'inbox.button.addRoute': 'Add route',
  'inbox.button.saveRoute': 'Save route',
  'inbox.button.removeRoute': 'Remove route',
  'inbox.done.add': 'The route was added.',
  'inbox.done.save': 'The route was saved.',
  'inbox.done.remove': 'The route was removed.',
  // A refused action, and the fault beside a field.
  'inbox.refused.invalid': 'Some fields need attention.',
  'inbox.refused.form': 'The form could not be read. Try again.',
  'inbox.refused.transition': 'The message cannot move to that state from where it is.',
  'inbox.refused.spam':
    'This message is marked as spam. Remove the mark and reopen the message first.',
  'inbox.refused.closed': 'This message is closed. Reopen it first.',
  'inbox.refused.stale':
    'The message has changed since you opened it, so nothing was saved. It is shown here as it is now.',
  'inbox.refused.replyStale':
    'The replies or the state have changed since you opened this message, so your reply was not sent. Your text is still here: read what is new, then decide.',
  'inbox.refused.unsent':
    'The reply could not be sent and nothing was saved. Your text is still here. Try again later.',
  'inbox.refused.unsure':
    'Something failed while the reply was being sent, and the message has changed since. If your reply is among the replies below, it was sent: do not send it again.',
  'inbox.refused.routeStale':
    'The route has changed since you opened it, so nothing was saved. It is shown here as it is now.',
  'inbox.refused.routeInUse':
    'Messages were sent through this route, so it stays. You can stop offering it in the contact form.',
  'inbox.refused.routeBuiltIn': 'A built-in route is not removed.',
  'inbox.refused.routeNotFound': 'There is no such route.',
  'inbox.refused.notAllowed': 'You may not change the routes.',
  'inbox.fault.body':
    'Write 1 to 8 paragraphs of at most 1,000 characters each, with an empty line between them and no special or invisible characters.',
  'inbox.fault.assignee': 'Choose someone who can read this message, or nobody.',
  'inbox.fault.key':
    'Use at most 40 lower-case letters, digits and underscores, starting with a letter.',
  'inbox.fault.exists': 'Another route has this key.',
  'inbox.fault.label':
    'Write the English label: one line of at most 60 characters, without angle brackets.',
  'inbox.fault.translation':
    'Keep the label to one line of at most 60 characters, without angle brackets.',
  'inbox.fault.addressee': 'Choose a person or a role that can read the inbox.',
  'inbox.fault.listed': 'This route is never offered in the contact form.',
  'inbox.fault.unlisted': 'This route is always offered in the contact form.',
  'inbox.fault.position': 'Write a whole number from 0 to 99.',
  // docs/slices/P1-11.md, part 2: the builder of a season's questions.
  'questions.language.en': 'English',
  'questions.language.ro': 'Romanian',
  'questions.language.es': 'Spanish',
  'questions.marker.missing': '{language} missing',
  'questions.fault.invalid': 'Check this field.',

  'questions.type.short_text': 'Short text',
  'questions.type.long_text': 'Long text',
  'questions.type.single_choice': 'Single choice',
  'questions.type.multiple_choice': 'Multiple choice',
  'questions.type.number': 'Number',
  'questions.type.date': 'Date',
  'questions.type.yes_no': 'Yes or no',
  'questions.type.rating': 'Rating',
  'questions.type.file': 'File',

  'questions.page.link': 'Questions of the form',
  'questions.page.title': 'Questions of the form: {name}',
  'questions.page.back': 'Back to the season',

  'questions.open.first': 'No questions yet',
  'questions.open.firstText':
    'The application asks its own fixed questions. Add here what only this season asks: the questions are kept in a draft until you publish it.',
  'questions.open.title': 'Version {number} is published',
  'questions.open.text':
    'Applicants answer this version. To change the questions, open a draft: it starts with the same questions and becomes a new version when you publish it.',
  'questions.open.read': 'Read version {number} (questions: {count})',

  'questions.draft.title': 'Draft of version {number}',
  'questions.draft.saved': 'Saved {time}. Applicants do not see a draft.',
  'questions.draft.unchanged': 'The questions are the same as in version {number}.',
  'questions.draft.unchangedFirst':
    'The draft has no questions. Published like this, it says that this season asks nothing more.',
  'questions.draft.missing': 'Missing translations: Romanian {ro}, Spanish {es}.',
  'questions.draft.noneMissing': 'No translation is missing.',
  'questions.draft.previews': 'Previews of the draft',
  'questions.draft.preview': 'Preview in {language}',
  'questions.draft.questions': 'Questions',
  'questions.draft.empty': 'There are no questions in the draft. Add the first one.',

  'questions.card.heading': 'Question {place}: {type}',

  'questions.add.title': 'Add a question',
  'questions.add.full': 'The form holds {max} questions, the most it may.',
  'questions.add.type': 'Type: {type}.',
  'questions.add.other': 'Choose another type',
  'questions.add.next':
    'Once the question is added, you set on its card the hint, whether an answer is required, and the rest.',

  'questions.field.type': 'Type of question',
  'questions.field.label': 'Question',
  'questions.field.hint': 'Hint',
  'questions.field.required': 'An answer is required',
  'questions.field.class': 'Sensitive answer',
  'questions.field.options': 'Options',
  'questions.field.maxLength': 'Longest answer, in characters',
  'questions.field.minSelected': 'Fewest options to choose',
  'questions.field.maxSelected': 'Most options to choose',
  'questions.field.min': 'Smallest number',
  'questions.field.max': 'Largest number',
  'questions.field.min.date': 'Earliest date',
  'questions.field.max.date': 'Latest date',
  'questions.field.integer': 'Whole numbers only',
  'questions.field.scale': 'Steps of the rating',
  'questions.field.kinds': 'Files an applicant may attach',
  'questions.field.kinds.image': 'An image',
  'questions.field.kinds.pdf': 'A PDF',

  'questions.option.heading': 'Option {number}',
  'questions.option.new': 'Option {number} (new)',
  'questions.option.place': 'Place of option {number}',
  'questions.option.remove': 'Remove option {number} when the question is saved',

  'questions.hint.hint': 'A line under the question that helps to answer it. It may be left empty.',
  'questions.hint.class':
    'For health, faith, family and other private matters. The answer is stored apart from the others, for the few people who may read it.',
  'questions.hint.options':
    'From {min} to {max} options, each of {length} characters at most in each language. Rows left empty are not added.',
  'questions.hint.place': 'To move an option, change its place and save the question.',
  'questions.hint.maxLength': 'A whole number from 1 to {max}.',
  'questions.hint.selected': 'Leave it empty for no limit.',
  'questions.hint.bound': 'Leave it empty for no limit.',

  'questions.setting.maxLength': 'Longest answer: {max} characters',
  'questions.setting.minSelected': 'Fewest options to choose: {min}',
  'questions.setting.maxSelected': 'Most options to choose: {max}',
  'questions.setting.integer': 'Whole numbers only',
  'questions.setting.decimal': 'Decimals are taken',
  'questions.setting.min': 'Smallest number: {min}',
  'questions.setting.max': 'Largest number: {max}',
  'questions.setting.min.date': 'Earliest date: {min}',
  'questions.setting.max.date': 'Latest date: {max}',
  'questions.setting.scale': 'From 1 to {scale}',

  'questions.fact.required': 'Answer required',
  'questions.fact.optional': 'Answer optional',
  'questions.fact.settings': 'Settings',

  'questions.versions.title': 'Versions',
  'questions.versions.none': 'No version has been published yet.',
  'questions.versions.number': 'Version {number}',
  'questions.versions.draft': 'Draft',
  'questions.versions.current': 'Current',
  'questions.versions.published': 'Published {time}',
  'questions.versions.preview': 'Preview version {number}',

  'questions.version.title': 'Version {number} of the questions: {name}',
  'questions.version.draftSaved': 'Version {number}, a draft saved {time}.',
  'questions.version.publishedAt': 'Version {number}, published {time}.',
  'questions.version.previews': 'Previews of this version',
  'questions.version.empty': 'This version has no questions.',
  'questions.version.back': 'All questions and versions',
  'questions.version.notFound': 'There is no such version of the questions.',

  'questions.preview.title': 'Preview of the questions: {name}',
  'questions.preview.tag': 'Preview',
  'questions.preview.language': 'Language: {language}. Nothing you enter here is sent or kept.',
  'questions.preview.languages': 'This preview in each language',
  'questions.preview.missing': 'Texts without a translation, shown in English: {count}.',
  'questions.preview.toVersion': 'Read this version',
  'questions.preview.complete':
    'These answers could be sent: nothing is missing and every answer fits its question.',

  'questions.confirm.publish': 'Publish version {number}?',
  'questions.confirm.publishText':
    'Published questions cannot be changed. A later edit makes a new version.',
  'questions.confirm.missing':
    'These translations are missing. Readers of those languages see the English text:',
  'questions.confirm.discard': 'Discard the draft?',
  'questions.confirm.discardText':
    'Its changes are lost. Applicants keep answering version {number}.',
  'questions.confirm.discardFirst': 'Its questions are lost.',
  'questions.confirm.keep': 'Keep the draft',

  'questions.button.open-draft': 'Edit questions',
  'questions.button.choose': 'Continue',
  'questions.button.add': 'Add question',
  'questions.button.save': 'Save question',
  'questions.button.up': 'Move up',
  'questions.button.down': 'Move down',
  'questions.button.remove': 'Remove question',
  'questions.button.discard': 'Discard draft',
  'questions.button.publish': 'Publish',
  'questions.button.check': 'Check the answers',

  'questions.done.open-draft': 'The draft was opened.',
  'questions.done.add': 'The question was added.',
  'questions.done.update': 'The question was saved.',
  'questions.done.move': 'The question was moved.',
  'questions.done.remove': 'The question was removed.',
  'questions.done.discard': 'The draft was discarded.',
  'questions.done.publish': 'The questions were published.',

  'questions.refused.invalid': 'Some fields need attention.',
  'questions.refused.stale':
    'Someone else changed this draft in the meantime. Here it is as it is now: make your change again.',
  'questions.refused.not_a_draft':
    'That version is published, and a published version does not change. Open a draft to change the questions.',
  'questions.refused.archived':
    'This season is archived, so its questions can be read and not changed.',
  'questions.refused.not_found': 'That question or draft is no longer here.',
  'questions.refused.not_allowed': 'You may not make this change.',
  'questions.refused.form': 'The form could not be read. Try again.',
  'questions.refused.whole': 'The form as a whole',

  'questions.fault.blank': 'Fill this in.',
  'questions.fault.too_long': 'This is too long.',
  'questions.fault.markup': 'Put a space after each < sign, or remove it.',
  'questions.fault.control_character':
    'Remove the character that cannot be kept here, such as a tab or an invisible one.',
  'questions.fault.whole': 'Enter a whole number, in digits.',
  'questions.fault.place': 'Enter a whole number, in digits. The first place is 1.',
  'questions.fault.selected':
    'Enter a whole number from 1 to 30, in digits, or leave it empty for no limit.',
  'questions.fault.number': 'Enter a number in digits, for example 12 or 2.5.',
  'questions.fault.date': 'Enter a date that exists.',
  'questions.fault.out_of_range': 'This is outside what the setting takes.',
  'questions.fault.above_max': 'This limit is above the other one: lower it, or raise the other.',
  'questions.fault.above_option_count': 'This is more than the question has options.',
  'questions.fault.not_integer': 'This has decimals, and the question takes whole numbers only.',
  'questions.fault.option_count': 'Give at least 2 options, and at most 30.',
  'questions.fault.kinds': 'Choose at least one kind of file.',
  'questions.fault.question_count': 'The form holds too many questions.',
  'questions.fault.too_large':
    'The questions together are too large. Shorten a text or remove a question.',
  'questions.fault.format': 'This is not in the expected form.',
  // docs/slices/P1-12.md, part 3: the steps
  'applyPage.title': 'Apply',
  'applyPage.progress': 'Step {step} of {total}: {name}',
  'applyPage.steps': 'Steps of the application',
  'applyPage.stepSaved': 'Saved',
  'applyPage.savedMark': 'Draft saved',
  'applyPage.first':
    'Your answers are saved each time you continue, so you can stop and come back on any device. To begin, only your given name and your family name are needed; you can leave the rest empty now and fill it in later.',
  'applyPage.needed':
    'You can leave gaps now and fill them in later. To send your application, answer everything that is not marked as optional.',
  'applyPage.editing':
    'You are changing an answer in the application you have already sent. Everything that is not marked as optional has to stay filled in.',
  'applyPage.group.pastor': "Your pastor's contact details",
  'applyPage.group.emergency': 'Emergency contact',
  'applyPage.guardian.next':
    'When you send your application, we ask them for their consent: by email if you gave their email address, otherwise the team asks them by phone or on paper.',
  'applyPage.guardian.sent':
    'When you save these details, we ask them for their consent: by email if you gave their email address, otherwise the team asks them by phone or on paper.',
  'applyPage.guardian.again':
    "Saving new details sends no email. After you save, press “{button}” on your application's page, and the request goes to the new address.",
  'applyPage.part':
    'Some of these details were saved on {date}, but not all that are needed. They are not shown again: type them all again.',
  'applyPage.choose.code': 'Choose a country',
  'applyPage.choose.residence': 'The same country as my phone number',
  'applyPage.child.title': 'Child {number}',
  'applyPage.child.field': '{field} (child {number})',
  'applyPage.child.add': 'Add another child',
  'applyPage.child.remove': 'Remove this child from the list when I continue',
  'applyPage.consent.privacy.title': 'Privacy notice',
  'applyPage.consent.privacy': 'Read the privacy notice',
  'applyPage.consent.conduct.title': 'Participation rules',
  'applyPage.consent.conduct': 'Read the participation rules',
  'applyPage.consent.newsletter': 'Send me news by email',
  'applyPage.consent.renewed':
    'This text has changed since you answered, or it is now in another language. Read it and answer again.',
  'applyPage.consent.unpublished':
    'This text is not published yet, so there is nothing to agree to now. Come back to this step once it is: your application cannot be sent before.',
  'applyPage.summary': 'Some answers need another look. Nothing was saved yet.',
  'applyPage.fault.tick': 'Tick this box; the application cannot be sent without it.',
  'applyPage.fault.either': 'Give a phone number, an email address or both.',
  'applyPage.fault.medical': 'Fill in at least one of these three, or answer No above.',
  'applyPage.fault.children': 'Add at least one child, or answer No above.',
  'applyPage.fault.phoneCountry': 'Choose the country of this phone number.',
  'applyPage.fault.birthDate':
    'Enter a date of birth from 1900 on, and no later than the first day of the mission.',
  'applyPage.fault.age':
    'Enter an age from 0 to 17. Anyone who is 18 or older applies for themselves.',
  'applyPage.notice.again':
    'Nothing was saved, because this page was open for too long. What you typed is still here: check it and continue.',
  'applyPage.notice.foreign':
    'Nothing was saved, because this form was opened for someone else or could not be read. The step is shown as it is now: fill it in and continue.',
  'applyPage.notice.fast':
    'That was too quick for us, so nothing was saved. Wait a moment, then continue.',
  'applyPage.notice.unreadable':
    'What you sent could not be read, so nothing was saved. Fill in this step again.',
  'applyPage.notice.limit':
    'Too many attempts in a short time, so nothing was saved. What you typed is still here: wait a while, then continue.',
  'applyPage.notice.stale':
    'This step was saved from another page or device after you opened it. It is shown as it is now, and what you typed here was not saved.',
  'applyPage.notice.texts':
    'The text of a consent has changed since you opened this step, so nothing was saved. Read it and answer again.',
  'applyPage.notice.held':
    'We already know the email address of your account under another person, so nothing was saved. Write to us and we will put it right.',
  'applyPage.notice.failed':
    'Your answers could not be saved right now. They are still here: try again in a few minutes.',
  'applyPage.notice.changed':
    'Some questions of this season have changed since your draft was last saved. Look at them before you send.',
  'applyPage.notice.closed':
    'This season no longer takes applications. Your draft cannot be sent any more, and it is deleted 90 days after registration closes.',
  'applyPage.typed': 'What you had typed',
  'applyPage.contact': 'Write to us',
  'applyPage.honeypot': 'Leave this field empty',
  // The buttons: 18 characters at most in every language.
  'applyPage.button.next': 'Continue',
  'applyPage.button.review': 'Check answers',
  'applyPage.button.back': 'Back',
  'applyPage.button.leave': 'Save and leave',
  'applyPage.button.save': 'Save',
  'applyPage.button.cancel': 'Leave it as it is',
  'applyPage.button.resume': 'Continue',
  'applyPage.saved.title': 'Your draft is saved',
  'applyPage.saved.text': 'You can close this page and come back on any device.',
  'applyPage.saved.until':
    'You can close this page and come back on any device. The application can be sent until {date}.',
  'applyPage.early.title': 'Not open yet',
  'applyPage.early.on': 'Applications for {season} open on {date}.',
  'applyPage.early.text': 'Applications for {season} are not open yet.',
  'applyPage.closed.title': 'Applications are closed',
  'applyPage.closed.text': '{season} no longer takes applications.',
  'applyPage.seasons': 'See the seasons',
  // docs/slices/P1-12.md, part 3: what was sent, and the refusals
  'applicationPage.title': 'Your application',
  'applicationPage.own': 'Your applications',
  'applicationPage.own.empty': 'You have not applied for a season yet.',
  'applicationPage.own.apply': 'See the seasons',
  'applicationPage.unverified.title': 'Confirm your email address first',
  'applicationPage.unverified.text':
    'To apply, your account needs an email address that you have confirmed. Sign out, sign in again and confirm your address when you are asked.',
  'applicationPage.seasons.title': 'Choose a season',
  'applicationPage.seasons.intro': 'These seasons are taking applications now.',
  'applicationPage.seasons.apply': 'Apply',
  'applicationPage.seasons.applyTo': 'Apply: {season}',
  'applicationPage.none.title': 'No season is taking applications',
  'applicationPage.none.next': 'Applications for {season} open on {date}.',
  'applicationPage.none.unknown':
    'There is no date yet for the next one. It will be announced on the public site.',
  'applicationPage.site': 'Go to the site',
  'applicationPage.review.intro':
    'This is what you will send to take part in {season}. Read it through and change whatever needs changing.',
  'applicationPage.missing.title': 'Something is still missing',
  'applicationPage.missing.text': 'Open each of these steps and complete it before you send.',
  'applicationPage.answers': 'Your answers',
  'applicationPage.edit': 'Edit',
  'applicationPage.editStep': 'Edit: {step}',
  'applicationPage.given': 'Given on {date}. These details are not shown again.',
  'applicationPage.given.part':
    'Given on {date}, but something is missing. These details are not shown again.',
  'applicationPage.pastor': "Your pastor's contact details",
  'applicationPage.guardian.contact': "Your parent or guardian's contact details",
  'applicationPage.child': 'Child {number}',
  'applicationPage.child.answer': '{name}, age {age}. T-shirt: {size}.',
  'applicationPage.send.title': 'Send your application',
  'applicationPage.send.text':
    'After you send it, you can still change your answers until the team begins to review them.',
  'applicationPage.send': 'Send application',
  'applicationPage.send.closed':
    'This season is not taking applications now, so this draft cannot be sent. A draft that is never sent is deleted 90 days after registration closes.',
  'applicationPage.sentOn': 'Sent on {date}',
  'applicationPage.closesOn': 'You can send it until {date}.',
  'applicationPage.continue': 'Continue',
  'applicationPage.next.draft': 'Your answers are saved, but the application has not been sent.',
  'applicationPage.next.submitted':
    'The team will read your application. There is no set date for the decision: we will email you when it is made, and you will also see it on this page.',
  'applicationPage.next.in_review':
    'The team is reading your application, and your answers can no longer be changed. There is no set date for the decision: we will email you when it is made, and you will also see it on this page.',
  'applicationPage.next.accepted':
    'You have a place in this season. The team will write to you about what comes next.',
  'applicationPage.next.waitlisted':
    'There is no place for you at the moment. If one becomes free, the team will write to you.',
  'applicationPage.next.declined':
    'The team cannot offer you a place this time. Thank you for wanting to serve.',
  'applicationPage.next.withdrawn':
    'You withdrew this application, and the team will not consider it. If this was not your wish, or you change your mind, write to the team.',
  'applicationPage.done.sent':
    'Your application has been sent. An email to confirm it is on its way to you.',
  'applicationPage.done.saved': 'Your changes are saved.',
  'applicationPage.done.savedDraft': 'Your draft is saved. You can come back to it on any device.',
  'applicationPage.done.withdrawn': 'Your application has been withdrawn.',
  'applicationPage.done.asked': 'A new email is on its way to your parent or guardian.',
  'applicationPage.done.noEmail':
    'No email was sent: there is no email address among the details of your parent or guardian. The team will ask for their consent by phone or on paper.',
  'applicationPage.guardian.title': 'Consent of your parent or guardian',
  'applicationPage.guardian.why':
    'You will be under 18 when the season starts, so you can be accepted only with this consent.',
  'applicationPage.guardian.notAsked':
    'Your parent or guardian has not been asked yet. When you send your application, we ask them for their consent: by email if you gave their email address, otherwise the team asks them by phone or on paper.',
  'applicationPage.guardian.details':
    "Your parent or guardian's contact details are missing or incomplete, so we cannot ask for their consent.",
  'applicationPage.guardian.noEmail':
    'No email has been sent to your parent or guardian. If you gave no email address for them, the team will ask for their consent by phone or on paper.',
  'applicationPage.guardian.waiting':
    'We asked on {asked}. The email to your parent or guardian is on its way, and its link can be used until {until}.',
  'applicationPage.guardian.asked':
    'We asked by email on {asked}. Your parent or guardian can answer with the link in that email until {until}.',
  'applicationPage.guardian.undelivered':
    'The email of {asked} could not be delivered to your parent or guardian. The address you gave may be wrong. If they have no email address, the team will ask for their consent by phone or on paper.',
  'applicationPage.guardian.unsent':
    'The email of {asked} to your parent or guardian could not be sent.',
  'applicationPage.guardian.expired':
    'We asked by email on {asked}, and the link could be used until {until}. No answer came.',
  'applicationPage.guardian.given': 'Your parent or guardian has given their consent.',
  'applicationPage.guardian.declined': 'Your parent or guardian has not given their consent.',
  'applicationPage.guardian.ask': 'Ask again',
  'applicationPage.guardian.limit':
    'We cannot send another email for now. Try again tomorrow, or write to the team.',
  'applicationPage.guardian.limitAll':
    'We cannot send any more emails for this application. Write to the team, and they will ask for the consent by phone or on paper.',
  'applicationPage.guardian.fill': 'Give their details',
  'applicationPage.guardian.change': 'Change details',
  'applicationPage.dates.title': 'Dates of the season',
  'applicationPage.dates.close': 'Last day to apply',
  'applicationPage.dates.training': 'Training day',
  'applicationPage.dates.mission': 'Mission',
  'applicationPage.dates.evaluation': 'Evaluation day',
  'applicationPage.dates.event': '{season}: {event}',
  'applicationPage.dates.calendar': 'Add to calendar',
  'applicationPage.sent.title': 'What you sent',
  'applicationPage.sent.edit': 'You can change your answers until the team begins to review them.',
  'applicationPage.rules': 'Read the participation rules',
  'applicationPage.withdraw': 'Withdraw',
  'applicationPage.withdraw.title': 'Withdraw your application',
  'applicationPage.withdraw.text':
    'If you can no longer take part, tell the team by withdrawing your application.',
  'applicationPage.withdraw.question': 'Do you want to withdraw your application?',
  'applicationPage.withdraw.warning':
    'You cannot undo this yourself, and you cannot apply for this season again. If you change your mind, only the team can put it right.',
  'applicationPage.withdraw.confirm': 'Yes, withdraw',
  'applicationPage.withdraw.keep': 'No, keep it',
  'applicationPage.refused.token':
    'Nothing was changed, because this page was opened for someone else or could not be read. It is shown as it is now: check it, then try again.',
  'applicationPage.refused.fast':
    'That was very quick, so nothing was changed. Check the page, then press the button again.',
  'applicationPage.refused.old':
    'This page had been open for more than a day, so nothing was changed. Check it, then try again.',
  'applicationPage.refused.limit':
    'There were too many requests, so nothing was changed. Try again later.',
  'applicationPage.refused.asked':
    'No new email was sent, because the limit of emails to your parent or guardian has been reached.',
  'applicationPage.refused.incomplete':
    'Your application was not sent, because something is missing.',
  'applicationPage.refused.formChanged':
    'Your application was not sent, because the questions of this season have changed. Open this step, save it to see the new questions, then come back and send.',
  'applicationPage.refused.closed':
    'Your application was not sent: this season cannot take it at the moment. A draft that is never sent is deleted 90 days after registration closes.',
  'applicationPage.refused.stale':
    'Your application has changed since you opened this page, so nothing was done. It is shown here as it is now. Check it, then try again.',
  'applicationPage.refused.notEditable':
    'This can no longer be done with your application as it is now.',
  'applicationPage.refused.failed':
    'Something went wrong. Check what this page shows now before you try again.',
  'applicationPage.refused.held':
    'We already know the email address of your account under another person, so nothing was changed. Write to us and we will put it right.',
  'refusedPage.home': 'Home page',
  'refusedPage.account': 'Your account',
  'refusedPage.notFound.title': 'There is nothing at this address',
  'refusedPage.notFound.text': 'Check the address, or start again from the home page.',
  'refusedPage.forbidden.title': 'You cannot open this page',
  'refusedPage.forbidden.text': 'The account you signed in with has no access to it.',
  'refusedPage.forbidden.account':
    'You are signed in as @{handle}, and this account has no access to it.',
  'refusedPage.forbidden.other':
    'If you have another account, sign out and sign in with that one. If you need access, ask the team.',
  'refusedPage.secondFactor.title': 'This page needs a second sign-in step',
  'refusedPage.secondFactor.text':
    'Your role opens it only when your account signs in with a second step, such as a code from an app.',
  'refusedPage.secondFactor.link': 'Set up the step',
  'refusedPage.recent.title': 'Sign in again to continue',
  'refusedPage.recent.text':
    'This page asks for a recent sign-in with a second step. You will come back here afterwards.',
  'refusedPage.recent.link': 'Sign in again',
  'refusedPage.provider.title': 'Your sign-in cannot be checked right now',
  'refusedPage.provider.text': 'The sign-in service is not answering. Try again in a few minutes.',
  // docs/slices/P1-12.md, part 3: the file of a question
  // Which files a question takes, under its label. The sizes are the limits of packages/media.
  'applyFile.kinds.image': 'A picture (JPEG, PNG, WebP or AVIF) of at most 25 MB.',
  'applyFile.kinds.pdf': 'A PDF of at most 20 MB.',
  'applyFile.kinds.both':
    'A picture (JPEG, PNG, WebP or AVIF) of at most 25 MB, or a PDF of at most 20 MB.',
  'applyFile.saveFirst':
    'A file is sent on its own. Press “{button}” to save your other answers first, then come back to this step to add the file. Otherwise, what you typed since the last save is lost.',
  // The buttons: 18 characters at most in every language.
  'applyFile.button.add': 'Add file',
  'applyFile.button.replace': 'Replace',
  'applyFile.button.remove': 'Remove',
  // The link to a file whose name held nothing that could be kept.
  'applyFile.unnamed': 'Your file',
  'applyFile.unreadable': 'This picture could not be opened. Add another one in its place.',
  'applyFile.unavailable': 'Your file cannot be shown just now. Try again later.',
  // What was done, and why nothing was.
  'applyFile.done.added': 'The file was added to your application.',
  'applyFile.done.removed': 'The file was removed.',
  'applyFile.refused.empty': 'Choose a file first.',
  'applyFile.refused.type':
    'This kind of file is not accepted here. Choose one of the kinds named above.',
  'applyFile.refused.size': 'This file is too large. Choose a smaller one.',
  'applyFile.refused.required':
    'This question needs a file, and your application is already sent. You can replace the file.',
  'applyFile.refused.stale':
    'Your application has changed since you opened this page, so the file was left as it was. Look at it as it is now, then try again.',
  'applyFile.refused.token':
    'Nothing was changed, because the form was opened for someone else or could not be read. Try again.',
  'applyFile.refused.fast': 'That was too quick for us. Try again.',
  'applyFile.refused.old': 'This page was open for too long. Try again.',
  'applyFile.refused.held':
    'We already know the email address of your account under another person, so nothing was changed. Write to us and we will put it right.',
  // The page of a post that could not be taken back to the form.
  'applyFile.page.size.title': 'This file is too large',
  'applyFile.page.size.text':
    'A picture can be at most 25 MB and a PDF at most 20 MB. Go back and choose a smaller file.',
  'applyFile.page.form.title': 'The file could not be read',
  'applyFile.page.form.text': 'Go back to the form and choose the file again.',
  'applyFile.page.limit.title': 'Too many files in a short time',
  'applyFile.page.limit.text': 'Wait a few minutes, then go back and try again.',
  'applyFile.page.unavailable.title': 'Files cannot be reached just now',
  'applyFile.page.unavailable.text': 'This is a fault on our side. Try again in a few minutes.',
  'applyFile.page.back': 'Back to the form',
} as const;

export type MessageKey = keyof typeof en;
