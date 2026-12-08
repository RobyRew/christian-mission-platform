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
    'The country of your phone number, which gives its calling code.',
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
    "The country of your pastor's phone number, which gives its calling code. It is stored encrypted.",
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
    'The mission works with children, so the team needs to know what you have done before.',
  'apply.field.earlierTrips.label': 'Earlier mission trips',
  'apply.field.earlierTrips.purpose':
    'It helps the team place you where your experience is most useful.',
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
    'So the team can look after you during the mission. These answers are stored encrypted.',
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
    "The country of the emergency contact's phone number, which gives its calling code.",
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
    "The country of your parent or guardian's phone number, which gives its calling code. It is stored encrypted.",
  'apply.field.guardian.phone.label': "Parent or guardian's phone number",
  'apply.field.guardian.phone.purpose':
    'The team can record their consent by phone. Give a phone number, an email address or both. They are stored encrypted.',
  'apply.field.guardian.email.label': "Parent or guardian's email address",
  'apply.field.guardian.email.purpose':
    'We send them a link to this address so that they can give their consent. It is stored encrypted.',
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
    'Their age on the first day of the mission, so the team can plan what they need.',
  'apply.field.dependent.tshirtSize.label': "Child's T-shirt size",
  'apply.field.dependent.tshirtSize.purpose':
    'Children who travel with you are counted in the T-shirt order too.',
  'apply.field.consents.privacy.label': 'I have read the privacy notice',
  'apply.field.consents.privacy.purpose':
    'It says what is done with your data; your application can be sent only once you have read it.',
  'apply.field.consents.conduct.label': 'I have read the code of conduct and will follow it',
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
  'season.field.kind': 'Kind',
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
} as const;

export type MessageKey = keyof typeof en;
