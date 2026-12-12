import type { MessageKey } from './en.ts';

/** The words of the interfaces in Romanian. */
export const ro: Record<MessageKey, string> = {
  'shell.skip': 'Sari la conținut',
  'shell.menu': 'Meniu',
  'shell.close': 'Închide',
  'shell.main': 'Meniu principal',
  'shell.home': '{organisation}, pagina principală',
  'shell.language': 'Limbă',
  'shell.apply': 'Înscrie-te',
  'shell.donate': 'Donează',

  'nav.mission': 'Misiunea',
  'nav.about': 'Despre noi',
  'nav.resources': 'Resurse',
  'nav.rules': 'Reguli și bagaj',
  'nav.getInvolved': 'Implică-te',
  'nav.contact': 'Contact',
  'nav.privacy': 'Confidențialitate',
  'nav.terms': 'Termeni',
  'nav.calendar': 'Calendarul',

  'footer.label': 'Subsol',
  'footer.site': 'Explorează',
  'footer.legal': 'Informații legale',

  'error.notFound.title': 'Pagina nu a fost găsită',
  'error.notFound.text':
    'La această adresă nu există nicio pagină. Poate a fost mutată sau linkul este greșit.',
  'error.server.title': 'Ceva nu a mers bine',
  'error.server.text':
    'Pagina nu a putut fi afișată. Te rugăm să încerci din nou peste câteva momente.',
  'error.home': 'Pagina principală',

  'home.state.announced.headline': 'Următoarea misiune se apropie',
  'home.state.announced.sentence':
    'Datele sunt stabilite. Citește despre ce este misiunea și pregătește-te să te alături echipei.',
  'home.state.registration_open.headline': 'Înscrierile sunt deschise',
  'home.state.registration_open.sentence':
    'Slujește printre copii într-o misiune, alături de o echipă unită. Înscrie-te acum și te ghidăm la fiecare pas.',
  'home.state.preparation.headline': 'Echipa se pregătește',
  'home.state.preparation.sentence':
    'Instruire, reguli și resurse pentru toți participanții. Autentifică-te ca să vezi ce îți trebuie înainte de plecare.',
  'home.state.in_mission.headline': 'Acum suntem acolo',
  'home.state.in_mission.sentence':
    'Echipa este chiar acum alături de copii. Darurile și rugăciunile tale susțin această lucrare.',
  'home.state.thanks.headline': 'Mulțumim pentru acest sezon',
  'home.state.thanks.sentence':
    'Împreună am slujit mulți copii, datorită fiecărui voluntar, fiecărei familii și fiecărui donator. Mulțumim!',
  'home.evergreen.headline': '{organisation}',
  'home.action.notify': 'Anunță-mă',
  'home.action.signIn': 'Autentifică-te',
  'home.countdown.days.one': 'zi',
  'home.countdown.days.few': 'zile',
  'home.countdown.days.other': 'de zile',
  'home.countdown.sentence.one': '{count} zi până la misiune',
  'home.countdown.sentence.few': '{count} zile până la misiune',
  'home.countdown.sentence.other': '{count} de zile până la misiune',
  'home.countdown.hours': 'ore',
  'home.countdown.minutes': 'minute',
  'home.countdown.seconds': 'secunde',
  'home.countdown.startsZone': 'Începe pe {date}, la ora {time} ({zone})',
  'home.countdown.startsLocal': 'Începe pe {date}, la ora {time} (ora ta locală)',
  'home.countdown.now': 'Acum suntem acolo',
  'home.countdown.pause': 'Pauză',
  'home.countdown.play': 'Pornește',
  'home.facts.when': 'Când',
  'home.facts.registrationOpens': 'Înscrierile încep',
  'home.facts.applyBy': 'Înscrieri până pe',
  'home.facts.contribution': 'Contribuție',
  'home.facts.otherRegions': 'Alte regiuni',
  'home.prepare.heading': 'Pregătește-te',
  'home.prepare.resources': 'Ghiduri, cântece și materiale pentru zilele de tabără.',
  'home.prepare.rules': 'Ce cerem fiecărui voluntar și cum te pregătești.',
  'home.prepare.calendar':
    'Toate datele importante ale sezonului, de la înscriere până la misiune.',
  'home.story.label': 'Povestea noastră',
  'home.finalCall.line': 'Vrei să faci parte din echipă?',

  'forms.required': 'obligatoriu',
  'forms.optional': 'opțional',
  'forms.yes': 'Da',
  'forms.no': 'Nu',
  'forms.rating': '{value} din {scale}',
  'forms.notAnswered': 'Fără răspuns',
  'forms.fileAttached': 'Fișier atașat',
  'forms.error.required': 'Răspunde la această întrebare.',
  'forms.error.too_long': 'Folosește mai puține caractere: cel mult {max}.',
  'forms.error.control_character':
    'Șterge tabulatoarele și alte caractere speciale sau invizibile.',
  'forms.error.markup': 'Pune un spațiu după fiecare semn < sau șterge-l.',
  'forms.error.not_a_number': 'Scrie un număr doar cu cifre, de exemplu 12 sau 2,5.',
  'forms.error.not_integer': 'Scrie un număr întreg, fără zecimale.',
  'forms.error.out_of_range': 'Folosește o valoare din intervalul permis.',
  'forms.error.out_of_range.between': 'Folosește o valoare de la {min} la {max}.',
  'forms.error.out_of_range.atLeast': 'Folosește o valoare de cel puțin {min}.',
  'forms.error.out_of_range.atMost': 'Folosește o valoare de cel mult {max}.',
  'forms.error.not_a_date': 'Scrie o dată care există, de exemplu 2027-07-15.',
  'forms.error.unknown_option': 'Alege una dintre opțiunile afișate.',
  'forms.error.too_few': 'Alege cel puțin {min} dintre opțiuni.',
  'forms.error.too_many': 'Alege cel mult {max} dintre opțiuni.',
  'forms.error.not_a_file': 'Atașează din nou fișierul.',
  'forms.error.unknown_question': 'Formularul s-a schimbat. Reîncarcă pagina și încearcă din nou.',
  'forms.error.wrong_type': 'Răspunsul nu a putut fi citit. Răspunde din nou la întrebare.',

  'email.footer.automatic': 'Acest mesaj a fost trimis de {organisation}.',

  'email.application.received.subject': 'Noutăți despre înscrierea ta pentru {season}',
  'email.application.received.preheader':
    'Deschide mesajul pentru a citi noutățile despre înscrierea ta.',
  'email.application.received.heading': 'Am primit înscrierea ta',
  'email.application.received.p1':
    'Bună, {givenName}! Îți mulțumim că te-ai înscris la {season} cu {organisation}.',
  'email.application.received.p2':
    'Am primit înscrierea ta. Echipa o va citi și îți va scrie din nou când vor fi noutăți.',
  'email.application.received.action': 'Vezi înscrierea',
  'email.application.in_review.subject': 'Noutăți despre înscrierea ta pentru {season}',
  'email.application.in_review.preheader':
    'Deschide mesajul pentru a citi noutățile despre înscrierea ta.',
  'email.application.in_review.heading': 'Înscrierea ta este în evaluare',
  'email.application.in_review.p1':
    'Bună, {givenName}! Echipa de la {organisation} a început să evalueze înscrierea ta pentru {season}.',
  'email.application.in_review.p2':
    'Deocamdată nu trebuie să faci nimic. Îți vom scrie din nou când se va lua o decizie.',
  'email.application.in_review.action': 'Vezi înscrierea',
  'email.application.accepted.subject': 'Noutăți despre înscrierea ta pentru {season}',
  'email.application.accepted.preheader':
    'Deschide mesajul pentru a citi noutățile despre înscrierea ta.',
  'email.application.accepted.heading': 'Înscrierea ta a fost acceptată',
  'email.application.accepted.p1':
    'Bună, {givenName}! Ne bucurăm să îți spunem că înscrierea ta pentru {season} a fost acceptată.',
  'email.application.accepted.p2':
    '{organisation} îți va trimite pașii următori și ce trebuie să pregătești înainte de începutul sezonului.',
  'email.application.accepted.action': 'Vezi înscrierea',
  'email.application.waitlisted.subject': 'Noutăți despre înscrierea ta pentru {season}',
  'email.application.waitlisted.preheader':
    'Deschide mesajul pentru a citi noutățile despre înscrierea ta.',
  'email.application.waitlisted.heading': 'Ești pe lista de așteptare',
  'email.application.waitlisted.p1':
    'Bună, {givenName}! Îți mulțumim pentru înscrierea la {season}. Deocamdată toate locurile sunt ocupate, așa că înscrierea ta este pe lista de așteptare.',
  'email.application.waitlisted.p2':
    'Dacă se eliberează un loc, {organisation} îți va scrie. Nu trebuie să te înscrii din nou.',
  'email.application.waitlisted.action': 'Vezi înscrierea',
  'email.application.declined.subject': 'Noutăți despre înscrierea ta pentru {season}',
  'email.application.declined.preheader':
    'Deschide mesajul pentru a citi noutățile despre înscrierea ta.',
  'email.application.declined.heading': 'Despre înscrierea ta',
  'email.application.declined.p1':
    'Bună, {givenName}! Îți mulțumim că te-ai înscris la {season}. După o analiză atentă, de data aceasta nu îți putem oferi un loc.',
  'email.application.declined.p2':
    'Îți suntem recunoscători pentru interesul față de {organisation} și sperăm să mai auzim de tine.',
  'email.application.declined.action': 'Vezi înscrierea',
  'email.application.withdrawn.subject': 'Noutăți despre înscrierea ta pentru {season}',
  'email.application.withdrawn.preheader':
    'Deschide mesajul pentru a citi noutățile despre înscrierea ta.',
  'email.application.withdrawn.heading': 'Înscrierea ta a fost retrasă',
  'email.application.withdrawn.p1':
    'Bună, {givenName}! Înscrierea ta pentru {season} a fost retrasă.',
  'email.application.withdrawn.p2':
    'Dacă nu ai dorit acest lucru sau te răzgândești, te rugăm să iei legătura cu {organisation}.',
  'email.application.withdrawn.action': 'Vezi înscrierea',
  'email.guardian.consent_request.subject': 'O cerere de acord pentru o înscriere',
  'email.guardian.consent_request.preheader':
    'O înscriere pentru {season} are nevoie de acordul unui părinte sau tutore.',
  'email.guardian.consent_request.heading': 'Acord pentru o înscriere',
  'email.guardian.consent_request.p1':
    'Bună, {guardianName}! {applicantName} s-a înscris la {season} cu {organisation} și te-a indicat ca părinte sau tutore.',
  'email.guardian.consent_request.p2':
    'Înscrierea poate continua doar cu acordul tău. Te rugăm să o citești, apoi să îți dai sau să îți refuzi acordul.',
  'email.guardian.consent_request.p3':
    'Dacă nu știi nimic despre această înscriere, poți ignora mesajul: nimic nu se va întâmpla fără acordul tău.',
  'email.guardian.consent_request.action': 'Vezi cererea',
  'email.contact.reply.subject': 'Un răspuns la mesajul tău',
  'email.contact.reply.preheader': 'Am răspuns la mesajul pe care ni l-ai trimis.',
  'email.contact.reply.heading': 'Îți mulțumim că ne-ai scris',
  'email.contact.reply.p1': 'Îți mulțumim că ai scris către {organisation}. Iată răspunsul nostru.',
  'email.role.waiting.subject': 'Un rol așteaptă al doilea pas de autentificare',
  'email.role.waiting.preheader': 'Adaugă un al doilea pas de autentificare pentru a-l folosi.',
  'email.role.waiting.heading': 'Noul tău rol te așteaptă',
  'email.role.waiting.p1': 'Bună, {givenName}! Ai primit rolul {role} pentru {scope}.',
  'email.role.waiting.p2':
    'Rolul devine activ după ce contul tău are un al doilea pas de autentificare, cum ar fi o cheie de acces sau o aplicație de autentificare. Până atunci nu oferă niciun acces.',
  'email.role.waiting.action': 'Configurează autentificarea',
  'email.role.active.subject': 'Rolul tău este acum activ',
  'email.role.active.preheader': 'Îl poți folosi de astăzi.',
  'email.role.active.heading': 'Rolul tău este activ',
  'email.role.active.p1': 'Bună, {givenName}! Rolul tău {role} pentru {scope} este acum activ.',
  'email.role.active.p2': 'Îl poți folosi la următoarea autentificare.',
  'email.role.active.action': 'Autentifică-te',
  'email.role.activated.subject': 'Un rol acordat de tine este acum activ',
  'email.role.activated.preheader': 'Persoana a adăugat al doilea pas de autentificare.',
  'email.role.activated.heading': 'Un rol acordat de tine este activ',
  'email.role.activated.p1':
    'Bună, {givenName}! {personName} a adăugat al doilea pas de autentificare, așa că rolul {role} pentru {scope}, acordat de tine, este acum activ.',
  'email.notice.application_digest.subject': 'Rezumatul zilnic al înscrierilor noi',
  'email.notice.application_digest.preheader': 'Înscrieri noi așteaptă evaluarea.',
  'email.notice.application_digest.heading': 'Înscrieri noi',
  'email.notice.application_digest.p1': 'Aceste sezoane au primit înscrieri de la ultimul rezumat.',
  'email.notice.application_digest.action': 'Vezi înscrierile',
  'email.notice.contact_alert.subject': 'Mesaje noi în căsuța de mesaje',
  'email.notice.contact_alert.preheader': 'Te așteaptă mesaje adresate ție.',
  'email.notice.contact_alert.heading': 'Mesaje noi pentru tine',
  'email.notice.contact_alert.p1':
    'Mesaje noi trimise prin formularul de contact și adresate ție te așteaptă în căsuța de mesaje. Deschide-o pentru a le citi.',
  'email.notice.contact_alert.action': 'Deschide mesajele',
  'email.notice.digest.season':
    '{season} — înscrieri noi: {submitted}; în așteptarea evaluării: {waiting}.',
  'email.notice.digest.more': 'Alte sezoane cu înscrieri noi: {count}.',
  'email.notice.alert.count': 'Mesaje în așteptare: {count}.',
  'email.notice.footerLink': 'Modifică aceste emailuri',

  // P1-07: the tone of a `rule_cards` card, said to a screen reader beside its title (decision 9).
  'blocks.ruleCards.do': 'De făcut',
  'blocks.ruleCards.dont': 'De evitat',
  'blocks.ruleCards.bring': 'De adus',
  'blocks.ruleCards.note': 'Bine de știut',

  // The six content pages (docs/slices/P1-07.md, part 1).
  'pages.empty.text': 'Această pagină este în lucru. Te rugăm să revii în curând.',
  'pages.about.description': 'Cine suntem, ce facem și oamenii care fac acest lucru.',
  'pages.mission.description': 'Următoarea misiune: datele, contribuția și cum poți participa.',
  'pages.rules.description': 'Cum slujim împreună, ce să porți și ce să iei cu tine.',
  'pages.getInvolved.description': 'Moduri de a participa, de a dărui și de a te pregăti.',
  'pages.privacy.description': 'Ce fac acest site și aplicațiile sale cu datele personale.',
  'pages.terms.description': 'Termenii de utilizare a acestui site și a aplicațiilor sale.',
  // The key dates (docs/slices/P1-S2.md).
  'pages.calendar.description':
    'Datele importante ale fiecărui sezon, de la înscriere până la ziua de evaluare.',
  'calendar.none': 'Datele importante nu sunt disponibile încă.',
  'calendar.past': 'A trecut',
  'calendar.startTime': 'la ora {time} ({zone})',
  'mission.none': 'Următoarea misiune nu a fost anunțată încă.',
  'mission.dates': 'Datele misiunii',
  'mission.date.registrationOpens': 'Înscrierile se deschid',
  'mission.date.registrationCloses': 'Înscrierile se închid',
  'mission.date.trainingDay': 'Ziua de instruire',
  'mission.date.start': 'Misiunea începe',
  'mission.date.end': 'Misiunea se încheie',
  'mission.date.evaluationDay': 'Ziua de evaluare',
  'mission.training.venue': 'Locul',
  'mission.training.address': 'Adresa',
  'mission.training.hour': 'Ora',
  'mission.costs': 'Contribuția pe regiuni',
  'getInvolved.packing': 'Ce să iei în bagaj',
  'getInvolved.letter.title': 'Scrisoare de susținere',
  'getInvolved.letter.text':
    'O scrisoare pe care să o dai bisericii, familiei și prietenilor tăi când le ceri să îți susțină misiunea.',
  'getInvolved.letter.download': 'Descarcă ({language})',

  // The public resources (docs/slices/P1-08.md, part 1).
  'resources.public.heading': 'Resurse',
  'resources.public.seasons': 'Sezoane',
  'resources.public.allSeasons': 'Toate sezoanele',
  'resources.public.pastSeasons': 'Sezoane trecute',
  'resources.public.kinds': 'Tip',
  'resources.public.allKinds': 'Toate tipurile',
  'resources.public.kind.lesson': 'Lecții',
  'resources.public.kind.song': 'Cântece',
  'resources.public.kind.planning': 'Planificare',
  'resources.public.kind.game': 'Jocuri',
  'resources.public.kind.support_letter': 'Scrisori',
  'resources.public.pastSeason': 'sezon trecut',
  'resources.public.language.en': 'engleză',
  'resources.public.language.ro': 'română',
  'resources.public.language.es': 'spaniolă',
  'resources.public.pdf': 'PDF în {language}, {size}',
  'resources.public.link': 'Link în {language}',
  'resources.public.emptySeason': 'Pentru acest sezon nu s-a publicat încă nimic.',
  'resources.public.emptyAll': 'Nu s-a publicat încă nicio resursă. Te rugăm să revii în curând.',
  'resources.public.toAllSeasons': 'Toate sezoanele',

  // Contact and location proposals (docs/slices/P1-09.md, part 1).
  'contact.description':
    'Scrie-i echipei misiunii sau propune o locație pentru o misiune viitoare.',
  'contact.intro': 'Scrie-ne întrebarea ta și persoana potrivită îți va răspunde prin email.',
  'contact.form.heading': 'Scrie-ne',
  'contact.form.required': 'Toate câmpurile sunt obligatorii.',
  'contact.label.name': 'Numele tău',
  'contact.label.email': 'Adresa ta de email',
  'contact.label.route': 'Cine să citească mesajul',
  'contact.label.body': 'Mesajul tău',
  'contact.hint.email': 'O folosim doar ca să îți răspundem.',
  'contact.hint.length': 'Cel puțin {min} caractere.',
  'contact.route.general': 'Echipa misiunii',
  'contact.route.location': 'Propuneri de locații',
  'contact.send': 'Trimite mesajul',
  'contact.noscript':
    'Acest formular are nevoie de JavaScript, care verifică dacă îl trimite o persoană. Activează JavaScript ca să trimiți formularul.',
  'contact.unavailable':
    'Formularul nu este disponibil momentan. Te rugăm să încerci din nou mai târziu.',
  'contact.limit':
    'Din conexiunea ta s-au trimis mai multe formulare într-un timp scurt. Te rugăm să aștepți puțin și să trimiți din nou.',
  'contact.resend': 'Te rugăm să trimiți formularul din nou. Ce ai scris a rămas aici.',
  'contact.unreadable':
    'Formularul nu a putut fi citit așa cum a fost trimis. Te rugăm să îl completezi și să îl trimiți din nou.',
  'contact.botCheck':
    'Nu am putut confirma că formularul a fost trimis de o persoană. Te rugăm să îl trimiți din nou.',
  'contact.failed':
    'Formularul nu a putut fi trimis acum. Ce ai scris a rămas aici; te rugăm să încerci din nou peste câteva minute.',
  'contact.summary': 'Câteva câmpuri au nevoie de atenția ta',
  'contact.error.blank': 'Completează acest câmp.',
  'contact.error.too_short': 'Scrie cel puțin {min} caractere.',
  'contact.error.too_long': 'Folosește mai puține caractere: cel mult {max}.',
  'contact.error.markup': 'Pune un spațiu după fiecare semn < sau șterge-l.',
  'contact.error.control_character':
    'Șterge tabulatoarele și alte caractere speciale sau invizibile.',
  'contact.error.address': 'Scrie adresa de email întreagă, fără spații.',
  'contact.error.choice': 'Alege una dintre opțiunile afișate.',
  // Marked for the legal review (docs/slices/P1-09.md, Open 8): the sentence under the two forms about how
  // what is sent is used, written by the build until the owner gives it with a link to the privacy notice.
  'contact.privacy':
    'Folosim numele și adresa ta de email, iar într-o propunere și numărul tău de telefon și locația propusă, doar ca să îți răspundem și să analizăm ce ne-ai trimis.',
  'contact.privacy.link': 'Cum prelucrăm datele personale',
  'contact.honeypot': 'Lasă acest câmp gol',
  'contact.thanks.heading': 'Mulțumim că ne-ai scris',
  'contact.thanks.text':
    'Mesajul tău a ajuns la echipă. Răspunsul va veni prin email, în limba română.',
  'contact.thanks.again': 'Scrie alt mesaj',
  'contact.location.heading': 'Știi o locație pentru o misiune?',
  'contact.location.text':
    'Spune-ne despre o școală, o biserică sau o curte unde s-ar putea ține o misiune viitoare.',
  'contact.location.action': 'Propune o locație',
  'proposal.heading': 'Propune o locație',
  'proposal.intro':
    'Spune-ne despre o locație unde s-ar putea ține o misiune viitoare. Echipa citește fiecare propunere și răspunde prin email.',
  'proposal.description':
    'Propune o școală, o biserică sau o curte ca locație pentru o misiune viitoare.',
  'proposal.required': 'Toate câmpurile sunt obligatorii, în afară de cele marcate ca opționale.',
  'proposal.group.you': 'Despre tine',
  'proposal.group.place': 'Unde se află',
  'proposal.group.site': 'Locația',
  'proposal.group.why': 'De ce acolo',
  'proposal.label.phone': 'Numărul tău de telefon',
  'proposal.label.country': 'Țara',
  'proposal.label.region': 'Regiunea sau județul',
  'proposal.label.place': 'Orașul sau satul',
  'proposal.label.site': 'Tipul locației',
  'proposal.label.siteDetail': 'Descrie locația',
  'proposal.label.aim': 'Ce ar putea face misiunea acolo',
  'proposal.label.reason': 'De ce această locație',
  'proposal.hint.phone': 'Doar dacă vrei să te și sunăm.',
  'proposal.hint.siteDetail': 'Obligatoriu când alegi Altul.',
  'proposal.choose.country': 'Alege țara',
  'proposal.site.school': 'Școală',
  'proposal.site.church': 'Biserică',
  'proposal.site.yard': 'Curte sau teren deschis',
  'proposal.site.other': 'Altul',
  'proposal.error.phone': 'Folosește doar cifre, spații și semnele + ( ) - .',
  'proposal.error.siteDetail': 'Descrie locația când alegi Altul.',
  'proposal.send': 'Trimite propunerea',
  'proposal.thanks.heading': 'Mulțumim pentru propunere',
  'proposal.thanks.text':
    'Propunerea ta a ajuns la echipă. Răspunsul va veni prin email, în limba română.',
  'proposal.thanks.again': 'Propune încă una',

  // The application (docs/slices/P1-12.md, part 1): the steps, the fields' labels and purposes, the options,
  // the messages of `FieldError`, the status words and the sentences of the two groups given.
  'apply.step.about': 'Despre tine',
  'apply.step.contact': 'Date de contact',
  'apply.step.church': 'Biserica',
  'apply.step.help': 'Cum poți ajuta',
  'apply.step.health': 'Sănătate și urgențe',
  'apply.step.guardian': 'Părinte sau tutore',
  'apply.step.dependents': 'Copii care călătoresc cu tine',
  'apply.step.season': 'Întrebările acestui sezon',
  'apply.step.consents': 'Acorduri',
  'apply.step.review': 'Verifică și trimite',
  'apply.field.email.label': 'Adresa de email',
  'apply.field.email.purpose':
    'Îți scriem despre înscrierea ta la această adresă, cea cu care te-ai autentificat.',
  'apply.field.givenName.label': 'Prenume',
  'apply.field.givenName.purpose': 'Ca echipa să știe cine ești și cum să ți se adreseze.',
  'apply.field.familyName.label': 'Nume de familie',
  'apply.field.familyName.purpose':
    'Împreună cu prenumele, te deosebește de alte persoane care se înscriu.',
  'apply.field.birthDate.label': 'Data nașterii',
  'apply.field.birthDate.purpose':
    'Vârsta ta în prima zi a misiunii arată dacă un părinte sau un tutore trebuie să își dea acordul.',
  'apply.field.languages.label': 'Limbile pe care le vorbești',
  'apply.field.languages.purpose':
    'Echipele se formează astfel încât fiecare să poată vorbi cu cei mici și cu ceilalți membri.',
  'apply.field.otherLanguage.label': 'Altă limbă',
  'apply.field.otherLanguage.purpose': 'Scrie limba pe care o vorbești și care nu este în listă.',
  'apply.field.tshirtSize.label': 'Mărimea tricoului',
  'apply.field.tshirtSize.purpose': 'Echipa comandă tricourile misiunii după mărime.',
  'apply.field.tshirtFit.label': 'Croiala tricoului',
  'apply.field.tshirtFit.purpose': 'Tricourile au două croieli; alege-o pe cea pe care o preferi.',
  'apply.field.phoneCountry.label': 'Prefixul țării',
  'apply.field.phoneCountry.purpose':
    'Țara numărului tău de telefon, care îi dă prefixul internațional. Alege-o înainte să scrii numărul.',
  'apply.field.phone.label': 'Număr de telefon',
  'apply.field.phone.purpose':
    'Ca echipa să te poată contacta repede înainte de misiune și în timpul ei.',
  'apply.field.country.label': 'Țara de reședință',
  'apply.field.country.purpose':
    'Stabilește regiunea ta, de care depind contribuția ta și coordonatorul tău regional.',
  'apply.field.city.label': 'Localitatea',
  'apply.field.city.purpose': 'Ajută echipa să planifice drumul spre misiune.',
  'apply.field.postalAddress.label': 'Adresa poștală',
  'apply.field.postalAddress.purpose': 'Opțional, pentru ce ar avea echipa de trimis prin poștă.',
  'apply.field.church.label': 'Biserica ta',
  'apply.field.church.purpose': 'Echipa vrea să știe din ce biserică faci parte.',
  'apply.field.pastor.name.label': 'Numele pastorului tău',
  'apply.field.pastor.name.purpose':
    'Echipa îl păstrează ca să știe cine îți conduce biserica; nu este folosit pentru a-l contacta pe pastor. Numele este păstrat criptat.',
  'apply.field.pastor.phoneCountry.label': 'Prefixul țării pentru telefonul pastorului',
  'apply.field.pastor.phoneCountry.purpose':
    'Țara numărului de telefon al pastorului, care îi dă prefixul internațional. Alege-o înainte să scrii numărul. Este păstrată criptat.',
  'apply.field.pastor.phone.label': 'Numărul de telefon al pastorului',
  'apply.field.pastor.phone.purpose':
    'Scrie un număr de telefon, o adresă de email sau pe amândouă. Sunt păstrate criptat.',
  'apply.field.pastor.email.label': 'Adresa de email a pastorului',
  'apply.field.pastor.email.purpose':
    'Scrie o adresă de email, un număr de telefon sau pe amândouă. Sunt păstrate criptat.',
  'apply.field.service.label': 'Slujirea ta în biserică sau în comunitate',
  'apply.field.service.purpose': 'Arată echipei experiența pe care o aduci.',
  'apply.field.experienceChildren.label': 'Experiența ta în lucrul cu copii',
  'apply.field.experienceChildren.purpose':
    'Misiunea lucrează cu copii, așa că echipa trebuie să știe ce ai mai făcut până acum. Dacă nu ai încă experiență, scrie acest lucru.',
  'apply.field.earlierTrips.label': 'Misiuni la care ai participat',
  'apply.field.earlierTrips.purpose':
    'Ajută echipa să te pună acolo unde experiența ta este cel mai folositoare. Dacă aceasta este prima ta misiune, scrie acest lucru.',
  'apply.field.helpDuring.label': 'Cum ai vrea să ajuți în timpul misiunii',
  'apply.field.helpDuring.purpose':
    'Echipa folosește alegerile tale ca să planifice activitățile fiecărei zile.',
  'apply.field.helpDuringOther.label': 'Alt fel de a ajuta în timpul misiunii',
  'apply.field.helpDuringOther.purpose': 'Descrie felul de a ajuta care nu este în listă.',
  'apply.field.helpBefore.label': 'Cum ai vrea să ajuți înainte de misiune',
  'apply.field.helpBefore.purpose':
    'Multă muncă se face înainte de plecare; așa află echipa unde te poți implica.',
  'apply.field.helpBeforeOther.label': 'Alt fel de a ajuta înainte de misiune',
  'apply.field.helpBeforeOther.purpose': 'Descrie felul de a ajuta care nu este în listă.',
  'apply.field.serveWith.label': 'Aș vrea să slujesc împreună cu…',
  'apply.field.serveWith.purpose':
    'Opțional. Echipa ține cont de dorința ta când formează echipele; nu obligă pe nimeni.',
  'apply.field.preferredLocation.label': 'Locul preferat',
  'apply.field.preferredLocation.purpose':
    'Opțional. Echipa ține cont de dorința ta când te repartizează; nu obligă pe nimeni.',
  'apply.field.medical.hasNeeds.label': 'Ai nevoi medicale, alergii sau o dietă specială?',
  'apply.field.medical.hasNeeds.purpose':
    'Ca echipa să aibă grijă de tine în timpul misiunii. Dacă răspunzi Da, completează cel puțin unul dintre cele trei câmpuri care apar. Aceste răspunsuri sunt păstrate criptat.',
  'apply.field.medical.needs.label': 'Nevoi medicale',
  'apply.field.medical.needs.purpose':
    'Afecțiuni sau medicamente despre care echipa trebuie să știe ca să aibă grijă de tine.',
  'apply.field.medical.allergies.label': 'Alergii',
  'apply.field.medical.allergies.purpose':
    'Alergii la alimente, medicamente sau altceva, ca să poată fi evitate.',
  'apply.field.medical.diet.label': 'Dietă',
  'apply.field.medical.diet.purpose':
    'Ce nu poți sau nu vrei să mănânci, ca mesele să fie planificate pentru tine.',
  'apply.field.emergency.name.label': 'Numele persoanei de contact în caz de urgență',
  'apply.field.emergency.name.purpose':
    'Persoana pe care echipa o sună dacă ți se întâmplă ceva în timpul misiunii.',
  'apply.field.emergency.relationship.label': 'Ce relație are cu tine',
  'apply.field.emergency.relationship.purpose':
    'Spune echipei pe cine sună, de exemplu un părinte, soțul, soția sau un prieten.',
  'apply.field.emergency.phoneCountry.label':
    'Prefixul țării pentru telefonul persoanei de contact în caz de urgență',
  'apply.field.emergency.phoneCountry.purpose':
    'Țara numărului de telefon al persoanei de contact, care îi dă prefixul internațional. Alege-o înainte să scrii numărul.',
  'apply.field.emergency.phone.label': 'Telefonul persoanei de contact în caz de urgență',
  'apply.field.emergency.phone.purpose':
    'Un număr la care poate fi găsită; trebuie să fie diferit de al tău.',
  'apply.field.guardian.name.label': 'Numele părintelui sau al tutorelui',
  'apply.field.guardian.name.purpose':
    'Nu ai 18 ani împliniți în prima zi a misiunii, așa că un părinte sau un tutore trebuie să își dea acordul pentru înscrierea ta. Datele lui sau ale ei sunt păstrate criptat.',
  'apply.field.guardian.relationship.label': 'Ce relație are cu tine',
  'apply.field.guardian.relationship.purpose':
    'De exemplu mamă, tată sau tutore legal. Spune echipei cine își dă acordul pentru tine. Relația este păstrată criptat.',
  'apply.field.guardian.phoneCountry.label':
    'Prefixul țării pentru telefonul părintelui sau al tutorelui',
  'apply.field.guardian.phoneCountry.purpose':
    'Țara numărului de telefon al părintelui sau al tutorelui, care îi dă prefixul internațional. Alege-o înainte să scrii numărul. Este păstrată criptat.',
  'apply.field.guardian.phone.label': 'Telefonul părintelui sau al tutorelui',
  'apply.field.guardian.phone.purpose':
    'Echipa îi poate înregistra acordul și prin telefon. Scrie un număr de telefon, o adresă de email sau pe amândouă. Sunt păstrate criptat.',
  'apply.field.guardian.email.label': 'Adresa de email a părintelui sau a tutorelui',
  'apply.field.guardian.email.purpose':
    'Îi trimitem la această adresă un link prin care își poate da acordul. Scrie o adresă de email, un număr de telefon sau pe amândouă. Sunt păstrate criptat.',
  'apply.field.guardian.locale.label': 'Limba lui sau a ei',
  'apply.field.guardian.locale.purpose':
    'Limba emailului pe care i-l trimitem. Este păstrată criptat.',
  'apply.field.hasDependents.label': 'Călătoresc copii cu tine?',
  'apply.field.hasDependents.purpose':
    'Fiecare copil care călătorește cu tine intră în numărătoarea echipei și în comenzi.',
  'apply.field.dependent.name.label': 'Numele copilului',
  'apply.field.dependent.name.purpose': 'Ca echipa să știe cine călătorește cu tine.',
  'apply.field.dependent.age.label': 'Vârsta copilului',
  'apply.field.dependent.age.purpose':
    'Vârsta în prima zi a misiunii, de la 0 la 17 ani, ca echipa să poată planifica de ce are nevoie. Cine are 18 ani sau mai mult se înscrie pe cont propriu.',
  'apply.field.dependent.tshirtSize.label': 'Mărimea tricoului copilului',
  'apply.field.dependent.tshirtSize.purpose':
    'Fiecare copil care călătorește cu tine este inclus și în comanda de tricouri.',
  'apply.field.consents.privacy.label': 'Am citit nota de confidențialitate',
  'apply.field.consents.privacy.purpose':
    'Spune ce se face cu datele tale; înscrierea poate fi trimisă doar după ce ai citit-o.',
  'apply.field.consents.conduct.label': 'Am citit regulile de participare și le voi respecta',
  'apply.field.consents.conduct.purpose':
    'Toți cei care slujesc în misiune acceptă aceleași reguli.',
  'apply.field.consents.photo.label': 'Fotografii și înregistrări',
  'apply.field.consents.photo.purpose':
    'Spune echipei dacă pot fi publicate imagini în care apari.',
  'apply.field.consents.newsletter.label': 'Noutăți prin email',
  'apply.field.consents.newsletter.purpose': 'Opțional. Nu bifa dacă nu vrei să le primești.',
  'apply.option.helpDuring.teach_lessons': 'Predarea lecțiilor biblice',
  'apply.option.helpDuring.teach_verses': 'Predarea versetelor de memorat',
  'apply.option.helpDuring.crafts': 'Lucru manual',
  'apply.option.helpDuring.sports': 'Sport',
  'apply.option.helpDuring.games': 'Jocuri',
  'apply.option.helpDuring.songs': 'Cântece și muzică',
  'apply.option.helpDuring.counsel_children': 'Consilierea copiilor',
  'apply.option.helpDuring.chapel': 'Momentul de închinare',
  'apply.option.helpDuring.other': 'Altceva',
  'apply.option.helpBefore.prayer': 'Rugăciune pentru misiune',
  'apply.option.helpBefore.games': 'Pregătirea jocurilor',
  'apply.option.helpBefore.skits': 'Pregătirea scenetelor',
  'apply.option.helpBefore.training_others': 'Instruirea altor voluntari',
  'apply.option.helpBefore.fundraising': 'Strângere de fonduri',
  'apply.option.helpBefore.donations': 'Colectarea donațiilor',
  'apply.option.helpBefore.other': 'Altceva',
  'apply.option.tshirtSizes.xs': 'Mărimea XS',
  'apply.option.tshirtSizes.s': 'Mărimea S',
  'apply.option.tshirtSizes.m': 'Mărimea M',
  'apply.option.tshirtSizes.l': 'Mărimea L',
  'apply.option.tshirtSizes.xl': 'Mărimea XL',
  'apply.option.tshirtSizes.xxl': 'Mărimea XXL',
  'apply.option.tshirtSizes.xxxl': 'Mărimea XXXL',
  'apply.option.tshirtFits.fitted': 'Croială cambrată',
  'apply.option.tshirtFits.straight': 'Croială dreaptă',
  'apply.option.childSizes.2-4': '2–4 ani',
  'apply.option.childSizes.5-6': '5–6 ani',
  'apply.option.childSizes.7-8': '7–8 ani',
  'apply.option.childSizes.9-11': '9–11 ani',
  'apply.option.childSizes.12-14': '12–14 ani',
  'apply.option.languages.ro': 'Română',
  'apply.option.languages.en': 'Engleză',
  'apply.option.languages.es': 'Spaniolă',
  'apply.option.languages.ru': 'Rusă',
  'apply.option.languages.uk': 'Ucraineană',
  'apply.option.languages.fr': 'Franceză',
  'apply.option.languages.de': 'Germană',
  'apply.option.languages.it': 'Italiană',
  'apply.option.languages.hu': 'Maghiară',
  'apply.option.languages.other': 'Altă limbă',
  'apply.error.required': 'Completează acest câmp.',
  'apply.error.too_long': 'Folosește mai puține caractere.',
  'apply.error.control_character':
    'Șterge tabulatoarele și alte caractere speciale sau invizibile.',
  'apply.error.markup': 'Pune un spațiu după fiecare semn < sau șterge-l.',
  'apply.error.not_a_date': 'Scrie o dată care există, de exemplu 2008-07-15.',
  'apply.error.out_of_range': 'Folosește o valoare din intervalul permis.',
  'apply.error.unknown_option': 'Alege una dintre opțiunile afișate.',
  'apply.error.too_few': 'Alege cel puțin una dintre opțiuni.',
  'apply.error.too_many': 'Alege mai puține dintre opțiuni.',
  'apply.error.not_a_phone':
    'Scrie un număr de telefon din țara aleasă, doar cu cifre, fără prefixul internațional.',
  'apply.error.not_an_email': 'Scrie adresa de email întreagă, fără spații.',
  'apply.error.same_phone': 'Scrie un număr diferit de propriul tău număr de telefon.',
  'apply.error.wrong_type': 'Răspunsul nu a putut fi citit. Completează din nou câmpul.',
  'apply.error.unknown_field': 'Formularul s-a schimbat. Reîncarcă pagina și încearcă din nou.',
  'apply.status.draft': 'Ciornă, netrimisă',
  'apply.status.submitted': 'Trimisă',
  'apply.status.in_review': 'În evaluare',
  'apply.status.accepted': 'Acceptată',
  'apply.status.waitlisted': 'Pe lista de așteptare',
  'apply.status.declined': 'Neacceptată de această dată',
  'apply.status.withdrawn': 'Retrasă',
  'apply.given.pastor':
    'Datele pastorului tău au fost completate pe {date}. Nu mai sunt afișate; scrie-le din nou pe toate doar dacă vrei să le înlocuiești.',
  'apply.given.guardian':
    'Datele părintelui sau ale tutorelui tău au fost completate pe {date}. Nu mai sunt afișate; scrie-le din nou pe toate doar dacă vrei să le înlocuiești.',
  'apply.given.on': 'Completate pe {date}',

  // Drafts for the legal review (I-09; docs/slices/P1-12.md, decision 18 and Open 4), as in English.
  'consent.photo.text':
    'Sunt de acord ca fotografiile și înregistrările în care apar, făcute în timpul misiunii, să fie publicate de organizație pe site-ul ei și în comunicările ei. Dacă îmi retrag acordul, retragerea se aplică pentru ce se publică de atunci încolo.',
  'consent.newsletter.text':
    'Vreau să primesc prin email noutăți despre sezoanele și evenimentele viitoare. Fiecare mesaj are un link prin care mă pot dezabona imediat.',
  'consent.guardian_processing.text':
    'Ca părinte sau tutore legal al persoanei minore numite mai sus, sunt de acord ca organizația să îi prelucreze datele personale pentru această înscriere și pentru misiune, inclusiv datele despre sănătatea ei, care sunt păstrate criptat.',
  'consent.guardian_rules.text':
    'Am citit regulile de participare la misiune și sunt de acord ca persoana minoră numită mai sus să participe potrivit lor.',
  'consent.guardian_photo.text':
    'Sunt de acord ca fotografiile și înregistrările în care apare persoana minoră numită mai sus, făcute în timpul misiunii, să fie publicate de organizație pe site-ul ei și în comunicările ei.',
  'consent.guardian_chat.text':
    'Sunt de acord ca persoana minoră numită mai sus să folosească chatul misiunii. O conversație între două persoane în care una dintre ele are sub 18 ani este supravegheată, iar ecranul arată acest lucru.',

  // The session of `app` (docs/slices/P0-02c.md, part 2).
  'account.signedInAs': 'Te-ai autentificat ca',
  'account.signOut': 'Deconectează-te',
  'account.title': 'Contul tău',
  'account.text': 'Acesta este contul cu care te-ai autentificat.',
  'account.notAdmitted.title': 'Acest cont nu este admis aici',
  'account.notAdmitted.text':
    'Acest site admite doar conturile aflate pe listă. Nu s-a deschis nicio sesiune.',
  'account.notAdmitted.back': 'Mergi la pagina principală',
  'admin.title': 'Administrare',
  'admin.text': 'Panourile de administrare vor apărea aici.',

  // The guardian's page (docs/slices/P1-12.md, part 2).
  'guardian.title': 'Acordul unui părinte sau tutore',
  'guardian.intro':
    '{name} s-a înscris pentru {season}. Pentru că {name} are sub 18 ani, înscrierea poate fi acceptată doar cu acordul unui părinte sau tutore legal.',
  'guardian.who':
    'Dacă nu ești părinte sau tutore legal pentru {name}, nu răspunde pe această pagină.',
  'guardian.processing.title': 'Date personale și de sănătate',
  'guardian.rules.title': 'Regulile de participare',
  'guardian.rules.link': 'Citește regulile de participare',
  'guardian.photo.title': 'Fotografii și înregistrări',
  'guardian.photo.no':
    'Dacă alegi Nu, fotografiile și înregistrările în care apare persoana minoră nu sunt publicate.',
  'guardian.chat.title': 'Chatul misiunii',
  'guardian.chat.no': 'Dacă alegi Nu, chatul misiunii nu se deschide pentru persoana minoră.',
  'guardian.agree': 'Sunt de acord',
  'guardian.give': 'Îmi dau acordul',
  'guardian.decline': 'Refuz',
  'guardian.declineText':
    'Dacă nu ești de acord, alege Refuz: atunci, la fiecare răspuns, se înregistrează că acordul nu a fost dat. Fără acest acord, înscrierea nu poate fi acceptată.',
  'guardian.summary': 'Lipsesc unele răspunsuri',
  'guardian.again':
    'Răspunsul tău nu a putut fi citit. Alege din nou unul dintre cele două butoane.',
  'guardian.error.agree': 'Bifează căsuța ca să îți dai acordul sau alege Refuz.',
  'guardian.error.choice': 'Alege da sau nu.',
  'guardian.thanks.title': 'Mulțumim',
  'guardian.thanks.given': 'Acordul tău pentru {name} a fost înregistrat.',
  'guardian.thanks.declined':
    'Răspunsul tău a fost înregistrat: nu ți-ai dat acordul pentru {name}.',
  'guardian.thanks.close': 'Poți închide această pagină.',
  'guardian.gone.title': 'Acest link nu mai poate fi folosit',
  'guardian.gone.text':
    'Dacă mai trebuie să răspunzi, roagă persoana care s-a înscris să ceară un link nou pentru tine.',
  'guardian.limit.title': 'Prea multe încercări',
  'guardian.limit.text': 'Așteaptă câteva minute, apoi deschide din nou linkul.',
  'guardian.unavailable.title': 'Această pagină nu este disponibilă acum',
  'guardian.unavailable.text': 'Te rugăm să încerci din nou mai târziu.',

  // The frame of `app`'s pages (docs/slices/P1-12.md, part 2): the skip link, the mark, the language
  // switch and the footer's legal links.
  'app.frame.skip': 'Sari la conținut',
  'app.frame.home': '{organisation}, pagina principală',
  'app.frame.language': 'Limbă',
  'app.frame.legal': 'Informații legale',

  // The footer's social links (docs/slices/P1-15.md, decision 16): the group's title and each network's
  // name, the link's text.
  'footer.social': 'Urmărește-ne',
  'footer.instagram': 'Instagram',
  'footer.facebook': 'Facebook',

  // The season editor of `app` (docs/slices/P1-01.md, part 2): the list, a new season, the season's page,
  // its state page and the regions (ruling 24). A key under `season.button.` or `region.button.` is drawn
  // as a button and keeps to 18 characters (ruling 31).
  'season.list.title': 'Sezoane',
  'season.list.intro': 'Fiecare sezon, starea lui și starea la care au ajuns datele lui.',
  'season.list.empty': 'Nu există încă niciun sezon.',
  'season.list.caption': 'Sezoane',
  'season.list.name': 'Sezon',
  'season.list.state': 'Stare',
  'season.list.dates': 'Date',
  'season.list.due': 'Conform datelor',
  'season.list.featured': 'Pagina principală',
  'season.list.isFeatured': 'Evidențiat',
  'season.list.notFeatured': 'Neevidențiat',
  'season.list.noDates': 'Încă fără date',
  'season.list.opens': 'Înscrierile se deschid pe {date}',
  'season.list.runs': 'De la {start} până la {end}',
  'season.list.regions': 'Regiuni și țări',
  'season.button.new': 'Sezon nou',
  'season.button.feature': 'Evidențiază',
  'season.button.unfeature': 'Nu mai evidenția',
  'season.due.current': 'Acolo unde îl plasează datele',
  'season.due.draft': 'O ciornă avansează doar manual',
  'season.due.final': 'Avansează doar manual',
  'season.due.ahead': 'Datele lui indică {state}',
  'season.due.pending': 'Avansează la următoarea rulare a avansării automate.',
  'season.due.off': 'În așteptare: avansarea automată este oprită.',
  'season.due.held': 'În așteptare din cauza:',

  'season.state.draft': 'Ciornă',
  'season.state.announced': 'Anunțat',
  'season.state.registration_open': 'Înscrieri deschise',
  'season.state.preparation': 'Pregătire',
  'season.state.in_mission': 'În misiune',
  'season.state.thanks': 'Mulțumiri',
  'season.state.archived': 'Arhivat',

  'season.new.title': 'Sezon nou',
  'season.new.intro':
    'Un sezon nou începe ca ciornă: nimic din el nu este public până când nu este anunțat.',
  'season.button.create': 'Creează sezonul',
  'season.button.save': 'Salvează sezonul',

  'season.page.title': 'Sezon: {name}',
  'season.page.back': 'Toate sezoanele',
  'season.page.inState': 'Stare: {state}',
  'season.page.toState': 'Stare și istoric',
  'season.section.identity': 'Nume și adresă',
  'season.section.dates': 'Date și oră',
  'season.section.training': 'Instruire',
  'season.section.advance': 'Avansare automată',
  'season.section.costs': 'Costuri pe regiuni',
  'season.section.contacts': 'Persoane de contact pe regiuni',
  'season.section.words': 'Cuvintele fiecărei stări',
  'season.section.hero': 'Imaginea principală',

  'season.field.slug': 'Numele din adresă',
  'season.field.name': 'Nume',
  'season.field.kind': 'Tip',
  'season.field.time_zone': 'Fus orar',
  'season.field.registration_opens_on': 'Înscrierile se deschid',
  'season.field.registration_closes_on': 'Înscrierile se închid',
  'season.field.training_day': 'Ziua de instruire',
  'season.field.starts_on': 'Misiunea începe',
  'season.field.ends_on': 'Misiunea se încheie',
  'season.field.evaluation_day': 'Ziua de evaluare',
  'season.field.start_hour': 'Ora de începere',
  'season.field.training_venue': 'Locul instruirii',
  'season.field.training_address': 'Adresa instruirii',
  'season.field.training_hour': 'Ora instruirii',
  'season.field.auto_advance': 'Avansare automată',
  'season.field.featured': 'Evidențiat',
  'season.field.headline': 'Titlu',
  'season.field.sentence': 'Frază',
  'season.field.amount_minor': 'Sumă',
  'season.field.currency': 'Monedă',
  'season.field.note': 'Notă',
  'season.field.person_id': 'Persoană de contact',
  'season.field.region': 'Regiune',
  'season.field.state': 'Stare',
  'season.field.hero_asset_id': 'Imaginea principală',
  'season.field.hero_alt': 'Text alternativ',
  'season.field.file': 'Fișierul imaginii',
  'season.field.key': 'Cheie',
  'season.field.position': 'Poziție',
  'season.field.countries': 'Țări',

  'season.hint.slug':
    'Litere mici, cifre și cratime. Face parte din adresă și nu se mai poate schimba după ce sezonul nu mai este ciornă.',
  'season.hint.slugFixed': 'Nu se mai poate schimba de când sezonul nu mai este ciornă.',
  'season.hint.time_zone': 'Datele și orele sezonului se citesc în acest fus orar.',
  'season.hint.start_hour':
    'Dacă rămâne gol, misiunea începe la ora 10:00, în fusul orar al sezonului.',
  'season.hint.amount':
    'De exemplu 150 sau 150.50. Las-o goală pentru un cost descris de nota lui.',
  'season.hint.currency': 'Trei majuscule, de exemplu EUR.',
  'season.hint.note': 'Apare lângă sumă sau singură, pentru o contribuție voluntară.',
  'season.hint.sentence': 'Opțional.',
  'season.hint.alt': 'Descrie imaginea pentru cineva care nu o poate vedea.',
  'season.hint.file': 'O imagine JPEG, PNG, WebP sau AVIF de cel mult 25 MB.',
  'season.language.en': 'Engleză',
  'season.language.ro': 'Română',
  'season.language.es': 'Spaniolă',
  'season.marker.missing': 'Lipsește: {language}',

  'season.advance.on': 'Pornită: sezonul avansează singur când îi sosesc datele.',
  'season.advance.off': 'Oprită: sezonul avansează doar când cineva îi schimbă starea.',
  'season.button.advanceOn': 'Pornește',
  'season.button.advanceOff': 'Oprește',

  'season.cost.none': 'Niciun cost stabilit.',
  'season.cost.voluntary': 'Voluntar: {note}',
  'season.button.saveCost': 'Salvează costul',
  'season.button.removeCost': 'Elimină costul',

  'season.contact.none': 'Nicio persoană de contact aleasă.',
  'season.contact.current': 'Persoană de contact: {name}',
  'season.contact.choose': 'Alege o persoană',
  'season.contact.noCandidates':
    'Nimeni cu un rol în echipă nu poate fi ales pentru această regiune.',
  'season.button.saveContact': 'Salvează persoana',
  'season.button.removeContact': 'Elimină persoana',

  'season.words.intro':
    'Ce spune pagina principală cât timp sezonul este în fiecare stare. O stare fără cuvintele ei proprii afișează cuvintele implicite.',
  'season.button.saveWords': 'Salvează cuvintele',

  'season.hero.none': 'Nu este setată nicio imagine.',
  'season.hero.current': 'Imaginea actuală',
  'season.hero.preview': 'O previzualizare a imaginii principale',
  'season.hero.decorative': 'Decorativă: nu are nevoie de text alternativ',
  'season.hero.asset.pending': 'Se pregătește',
  'season.hero.asset.ready': 'Gata',
  'season.hero.asset.failed': 'Nu a putut fi citită',
  'season.hero.assetState': 'Imagine: {state}',
  'season.hero.uploadTitle': 'Încarcă o imagine',
  'season.hero.uploadDraft': 'Imaginea devine imaginea principală imediat ce este încărcată.',
  'season.hero.uploadPublic':
    'Sezonul este public: imaginea încărcată este păstrată deoparte până alegi să o folosești.',
  'season.hero.stored': 'Imaginea încărcată',
  'season.hero.waiting': 'Reîncarcă pagina peste puțin timp ca să vezi dacă este gata.',
  'season.button.saveAlt': 'Salvează textul',
  'season.button.removeHero': 'Elimină imaginea',
  'season.button.upload': 'Încarcă imaginea',
  'season.button.useHero': 'Folosește imaginea',

  'season.statePage.title': 'Starea sezonului {name}',
  'season.statePage.current': 'Starea actuală: {state}',
  'season.statePage.back': 'Înapoi la sezon',
  'season.statePage.next': 'Starea următoare',
  'season.statePage.none': 'Un sezon arhivat nu mai avansează.',
  'season.statePage.blocked':
    'Această schimbare așteaptă până se rezolvă elementele care o blochează.',
  'season.statePage.ready': 'Nimic nu împiedică această schimbare.',
  'season.statePage.blocking': 'Blocante',
  'season.statePage.warnings': 'Avertismente',
  'season.statePage.warningsNote': 'Poți continua: fiecare avertisment are o soluție de rezervă.',
  'season.statePage.changed': 'Avertismentele acestei schimbări',
  'season.statePage.history': 'Istoric',
  'season.statePage.noHistory': 'Starea nu s-a schimbat încă.',
  'season.statePage.from': 'Din',
  'season.statePage.to': 'În',
  'season.statePage.by': 'De către',
  'season.statePage.when': 'Când',
  'season.statePage.person': 'O persoană',
  'season.statePage.automatic': 'Automat',
  'season.button.announced': 'Anunță',
  'season.button.registration_open': 'Deschide înscrieri',
  'season.button.preparation': 'Închide înscrieri',
  'season.button.in_mission': 'Începe misiunea',
  'season.button.thanks': 'Treci la mulțumiri',
  'season.button.archived': 'Arhivează',

  'season.item.date_missing': 'Lipsește o dată.',
  'season.item.form_unpublished': 'Nu este publicat niciun formular de înscriere.',
  'season.item.form_sensitive_file':
    'Formularul de înscriere cere un fișier într-un câmp sensibil.',
  'season.item.privacy_unpublished': 'Pagina de confidențialitate nu este publicată.',
  'season.item.name_untranslated': 'Numele nu este tradus.',
  'season.item.words_missing': 'Starea nu are un titlu propriu în engleză.',
  'season.item.words_untranslated': 'Cuvintele stării nu sunt traduse.',
  'season.item.cost_missing': 'O regiune nu are cost.',
  'season.item.contact_missing': 'O regiune nu are persoană de contact.',
  'season.item.training_missing': 'Lipsește un detaliu al instruirii.',
  'season.item.evaluation_missing': 'Lipsește ziua de evaluare.',
  'season.item.start_hour_default': 'Fără oră de începere: misiunea începe la ora 10:00.',
  'season.item.hero_missing': 'Nu este setată nicio imagine principală.',
  'season.item.hero_not_ready': 'Imaginea principală nu este gata.',
  'season.item.form_untranslated': 'Formularul de înscriere nu este tradus.',
  'season.item.block_untranslated': 'Un bloc al unei pagini nu este tradus.',
  'season.item.variable_unknown': 'O pagină numește o variabilă care nu există.',
  'season.item.variable_unresolved':
    'O pagină numește o variabilă căreia acest sezon nu îi dă nicio valoare.',
  'season.item.resource_untagged': 'O resursă nu aparține niciunui sezon.',
  'season.item.other': 'Un element al verificării: {code}.',
  'season.itemPart.field': 'Câmp',
  'season.itemPart.page': 'Pagină',
  'season.itemPart.block': 'Bloc',
  'season.itemPart.locale': 'Limbă',
  'season.itemPart.region': 'Regiune',
  'season.itemPart.variable': 'Variabilă',
  'season.itemPart.resource': 'Resursă',
  'season.itemPart.question': 'Întrebare',

  'season.done.create': 'Sezonul a fost creat.',
  'season.done.save': 'Sezonul a fost salvat.',
  'season.done.cost.set': 'Costul a fost salvat.',
  'season.done.cost.remove': 'Costul a fost eliminat.',
  'season.done.contact.set': 'Persoana de contact a fost salvată.',
  'season.done.contact.remove': 'Persoana de contact a fost eliminată.',
  'season.done.words.set': 'Cuvintele au fost salvate.',
  'season.done.hero.alt': 'Textul alternativ a fost salvat.',
  'season.done.hero.remove': 'Imaginea principală a fost eliminată.',
  'season.done.hero.upload': 'Imaginea a fost încărcată și setată ca imagine principală.',
  'season.done.hero.stored':
    'Imaginea a fost încărcată. Va fi folosită după ce este gata și o alegi.',
  'season.done.hero.use': 'Imaginea este acum imaginea principală.',
  'season.done.auto_advance': 'Avansarea automată a fost schimbată.',
  'season.done.state': 'Starea a fost schimbată.',
  'season.done.feature': 'Sezonul paginii principale a fost schimbat.',
  'season.done.region.save': 'Regiunea a fost salvată.',

  'season.error.type': 'Acest fișier nu este o imagine pe care site-ul o acceptă.',
  'season.error.not_ready': 'Imaginea nu este gata încă. Încearcă din nou peste puțin timp.',
  'season.error.not_found': 'Acest sezon sau această imagine nu mai există.',
  'season.error.failed': 'Imaginea nu a putut fi citită. Încearcă alt fișier.',
  'season.error.stale':
    'Altcineva a schimbat între timp acest sezon. Iată-l așa cum este acum: fă din nou schimbarea.',
  'season.error.not_allowed': 'Nu ai voie să faci această schimbare.',
  'season.error.invalid':
    'Schimbarea nu a putut fi făcută: o valoare nu este una pe care acest sezon o acceptă.',

  'season.refused.invalid': 'Unele câmpuri trebuie verificate.',
  'season.refused.form': 'Formularul nu a putut fi citit. Încearcă din nou.',
  'season.refused.not_ready': 'Un element blocant rămâne, așa că schimbarea nu a fost făcută.',
  'season.refused.missing': 'Nu există un astfel de sezon.',
  'season.fault.blank': 'Completează acest câmp.',
  'season.fault.too_long': 'Textul este prea lung.',
  'season.fault.format': 'Nu are forma așteptată.',
  'season.fault.order': 'Această dată nu este în ordine față de celelalte.',
  'season.fault.unknown': 'Aceasta nu este o valoare pe care site-ul o cunoaște.',
  'season.fault.repeated': 'O valoare apare de două ori.',
  'season.fault.markup':
    'Șterge parantezele unghiulare: un text care arată ca un marcaj nu este acceptat.',
  'season.fault.control_character':
    'Șterge caracterul care nu poate fi păstrat aici, de exemplu un rând nou într-un câmp de un singur rând.',
  'season.fault.candidate': 'Această persoană nu poate fi aleasă pentru regiune.',
  'season.fault.invalid': 'Verifică acest câmp.',
  'season.fault.taken':
    'O altă regiune are deja această cheie. Alege alta sau schimbă acea regiune în formularul ei.',

  'region.title': 'Regiuni',
  'region.intro':
    'Regiunile în ordinea lor. Un sezon are un cost și o persoană de contact pentru fiecare, iar țara unui vizitator îi arată site-ului care este regiunea lui.',
  'region.empty': 'Nu există încă nicio regiune.',
  'region.add': 'Adaugă o regiune',
  'region.edit': 'Regiunea {key}',
  'region.key': 'Cheie',
  'region.keyHint':
    'Litere mici, cifre și cratime, începând cu o literă. Nu se mai poate schimba după salvare.',
  'region.name': 'Nume',
  'region.position': 'Poziție',
  'region.positionHint': 'Un număr mai mic apare primul.',
  'region.countries': 'Țări',
  'region.countriesHint':
    'Coduri de două litere separate prin spații, de exemplu RO MD. O țară numită aici trece în această regiune; ca să o scoți, numește-o în altă regiune.',
  'region.noCountries': 'Nicio țară.',
  'region.button.save': 'Salvează regiunea',
  'season.fault.both':
    'Debifează căsuța sau șterge textul alternativ: o imagine este fie decorativă, fie descrisă.',
  'season.field.decorative': 'Decorativă',
  'season.section.season': 'Nume, date și instruire',
  // docs/slices/P1-04.md, part 2: the page editor, its list and its actions.
  'content.language.en': 'Engleză',
  'content.language.ro': 'Română',
  'content.language.es': 'Spaniolă',
  'content.marker.missing': 'Lipsește: {language}',

  'content.page.home': 'Pagina principală',
  'content.page.about': 'Despre noi',
  'content.page.mission': 'Misiunea',
  'content.page.resources': 'Resurse',
  'content.page.rules': 'Reguli',
  'content.page.calendar': 'Calendarul',
  'content.page.get-involved': 'Implică-te',
  'content.page.contact': 'Contact',
  'content.page.privacy': 'Confidențialitate',
  'content.page.terms': 'Termeni',

  'content.type.hero': 'Deschidere',
  'content.type.facts': 'Detalii',
  'content.type.story': 'Poveste',
  'content.type.numbers': 'Cifre',
  'content.type.steps': 'Pași',
  'content.type.donate': 'Donații',
  'content.type.questions': 'Întrebări',
  'content.type.call_to_action': 'Îndemn',
  'content.type.rich_text': 'Text formatat',
  'content.type.people': 'Oameni',
  'content.type.rule_cards': 'Carduri cu reguli',
  'content.type.unknown': 'Tip necunoscut',

  'content.list.title': 'Pagini',
  'content.list.intro':
    'Paginile site-ului public. Deschide o pagină ca să-i modifici ciorna, s-o previzualizezi și s-o publici.',
  'content.list.caption': 'Paginile, versiunea lor actuală, ciorna lor și traducerile care lipsesc',
  'content.list.page': 'Pagină',
  'content.list.current': 'Versiunea actuală',
  'content.list.draft': 'Ciornă',
  'content.list.missing': 'Traduceri care lipsesc',
  'content.list.revision': 'Versiunea {number}, publicată pe {time}',
  'content.list.notPublished': 'Nepublicată',
  'content.list.hasDraft': 'Salvată pe {time}',
  'content.list.noDraft': 'Nicio ciornă',
  'content.list.missingCounts': 'Română {ro}, spaniolă {es}',
  'content.list.noneMissing': 'Niciuna',

  'content.editor.title': '{page}: editorul paginii',
  'content.editor.back': 'Toate paginile',
  'content.editor.history': 'Istoric',
  'content.editor.current': 'Versiunea actuală: {number}, publicată pe {time}.',
  'content.editor.notPublished': 'Această pagină nu este publicată încă.',
  'content.editor.noDraftTitle': 'Nicio ciornă',
  'content.editor.noDraft':
    'Ca să modifici această pagină, deschide o ciornă. Ea pornește de la versiunea actuală, iar site-ul arată versiunea actuală până când ciorna este publicată.',
  'content.editor.draftTitle': 'Ciornă',
  'content.editor.draft': 'Salvată pe {time}.',
  'content.editor.missing': 'Traduceri care lipsesc: română {ro}, spaniolă {es}.',
  'content.editor.noneMissing': 'Nu lipsește nicio traducere.',
  'content.editor.previews': 'Previzualizările ciornei',
  'content.editor.preview': 'Previzualizare: {language}',
  'content.editor.publishHint':
    'Publicarea face din ciornă pagina pe care o arată site-ul. Un text în română sau în spaniolă care lipsește nu o oprește: în locul lui apare textul în engleză.',
  'content.editor.blocks': 'Blocuri',
  'content.editor.empty': 'Ciorna nu are încă niciun bloc.',
  'content.editor.full': 'Pagina are numărul maxim de blocuri: {max}.',

  'content.block.heading': '{type}, blocul {place}',
  'content.add.first': 'Blocul de adăugat la început',
  'content.add.after': 'Blocul de adăugat după acesta',

  'content.field.headline': 'Titlu',
  'content.field.sentence': 'Frază',
  'content.field.picture': 'Imagine',
  'content.field.link': 'Link',
  'content.field.heading': 'Subtitlu',
  'content.field.label': 'Etichetă',
  'content.field.value': 'Valoare',
  'content.field.words': 'Cuvinte',
  'content.field.figure': 'Cifră',
  'content.field.text': 'Text',
  'content.field.question': 'Întrebare',
  'content.field.answer': 'Răspuns',
  'content.field.line': 'Rând',
  'content.field.action': 'Acțiune',
  'content.field.actionKind': 'Ce face butonul',
  'content.field.body': 'Text',
  'content.field.name': 'Nume',
  'content.field.role': 'Rol',
  'content.field.region': 'Regiune',
  'content.field.title': 'Titlul cardului',
  'content.field.tone': 'Felul cardului',
  'content.field.facts': 'Detalii',
  'content.field.scenes': 'Scene',
  'content.field.figures': 'Cifre',
  'content.field.steps': 'Pași',
  'content.field.questions': 'Întrebări',
  'content.field.people': 'Oameni',
  'content.field.cards': 'Carduri',
  'content.field.items': 'Elemente',
  'content.field.alt': 'Text alternativ',
  'content.field.href': 'Adresă',

  'content.item.fact': 'Detaliul {number}',
  'content.item.scene': 'Scena {number}',
  'content.item.figure': 'Cifra {number}',
  'content.item.step': 'Pasul {number}',
  'content.item.question': 'Întrebarea {number}',
  'content.item.person': 'Persoana {number}',
  'content.item.card': 'Cardul {number}',
  'content.item.rule': 'Elementul {number}',
  'content.item.new': '{item}, de adăugat',
  'content.item.remove': 'Elimină la salvarea blocului',

  'content.tone.do': 'Permis',
  'content.tone.dont': 'Nepermis',
  'content.tone.bring': 'De luat',
  'content.tone.note': 'Notă',

  'content.action.apply': 'Înscriere',
  'content.action.donate': 'Donație',
  'content.action.link': 'Un link',

  'content.hint.limit': 'Numărul de caractere: cel mult {max} în fiecare limbă.',
  'content.hint.plain':
    'Numărul de caractere: cel mult {max}. Textul se scrie o singură dată pentru toate limbile.',
  'content.hint.required': 'Textul în engleză este necesar pentru publicare.',
  'content.hint.richText':
    'Lasă un rând gol între paragrafe. Un rând care începe cu ## sau ### este un subtitlu, cu - un element de listă, cu 1. un element de listă numerotată. Scrie **îngroșat**, _accentuat_ și [text](adresă).',
  'content.hint.figure': 'Un număr întreg, scris cu cifre. Numărul 0 nu este afișat.',
  'content.hint.count': 'Între {min} și {max} pentru publicare.',
  'content.hint.newItem':
    'Completat, este adăugat când blocul este salvat; lăsat gol, nu este adăugat.',
  'content.hint.link':
    'Completează eticheta și adresa sau lasă-le pe amândouă goale dacă nu vrei un link.',
  'content.hint.href':
    'O adresă care începe cu https:// sau o cale a acestui site care începe cu /, de exemplu /about.',
  'content.hint.action': 'Eticheta și adresa sunt folosite când butonul este un link.',
  'content.hint.alt':
    'Ce arată imaginea, pentru cineva care nu o poate vedea. Numărul de caractere: cel mult {max} în fiecare limbă. Textul în engleză este necesar pentru publicare, afară de cazul în care imaginea este decorativă.',
  'content.hint.decorative':
    'Bifează când imaginea nu adaugă nimic cuvintelor din jurul ei și lasă-i textul alternativ gol.',
  'content.hint.file':
    'O imagine JPEG, PNG, WebP sau AVIF. Este adăugată în ciornă când este încărcată.',
  'content.hint.replace': 'O imagine nouă o înlocuiește pe aceasta în ciornă.',
  'content.hint.uploadLater': 'Salvează mai întâi blocul; apoi îi poți încărca imaginea.',

  'content.picture.none': 'Nicio imagine încă.',
  'content.picture.processing': 'Se pregătește',
  'content.picture.failedTag': 'Eșuată',
  'content.picture.failed': 'Imaginea nu a putut fi citită. Încarcă alt fișier.',
  'content.picture.preview': 'Previzualizarea imaginii',
  'content.picture.decorative': 'Decorativă',
  'content.picture.remove': 'Elimină imaginea când blocul este salvat',
  'content.picture.file': 'Fișierul imaginii',

  'content.left.notCarried':
    'Aceste blocuri ale versiunii nu mai sunt valide, iar ciorna nu le conține:',
  'content.left.leftOut':
    'Aceste blocuri salvate ale ciornei nu mai sunt valide și sunt lăsate deoparte. Salvarea oricărui bloc le elimină, iar apoi ciorna poate fi publicată:',
  'content.left.block': '{type} ({key})',
  'content.left.noKey': 'fără cheie',

  'content.confirm.discard':
    'Renunți la ciornă? Schimbările ei se pierd, iar site-ul arată în continuare versiunea actuală.',
  'content.confirm.restore':
    'Restaurezi versiunea {number}? Ea înlocuiește ciorna, iar schimbările ciornei se pierd.',
  'content.confirm.keep': 'Păstrează ciorna',

  'content.button.open': 'Editează pagina',
  'content.button.save': 'Salvează blocul',
  'content.button.add': 'Adaugă blocul',
  'content.button.up': 'Mută în sus',
  'content.button.down': 'Mută în jos',
  'content.button.remove': 'Elimină blocul',
  'content.button.discard': 'Renunță la ciornă',
  'content.button.replace': 'Înlocuiește ciorna',
  'content.button.publish': 'Publică',
  'content.button.upload': 'Încarcă imaginea',

  'content.done.open': 'Ciorna a fost deschisă.',
  'content.done.save': 'Blocul a fost salvat.',
  'content.done.add': 'Blocul a fost adăugat.',
  'content.done.move': 'Blocul a fost mutat.',
  'content.done.remove': 'Blocul a fost eliminat.',
  'content.done.discard': 'S-a renunțat la ciornă.',
  'content.done.restore': 'Versiunea a fost restaurată în ciornă.',
  'content.done.publish': 'Pagina a fost publicată.',

  'content.refused.invalid': 'Unele câmpuri trebuie verificate.',
  'content.refused.stale':
    'Altcineva a schimbat între timp această ciornă. Iat-o așa cum este acum: fă din nou schimbarea.',
  'content.refused.no_draft': 'Această pagină nu are acum o ciornă. Deschide una ca s-o modifici.',
  'content.refused.not_a_draft':
    'Acea versiune este publicată, iar o versiune publicată nu se mai schimbă.',
  'content.refused.not_ready':
    'O imagine a ciornei nu este gata încă, așa că pagina nu a fost publicată. Încearcă din nou peste puțin timp:',
  'content.refused.not_found': 'Nu există pagina, blocul sau versiunea cerută.',
  'content.refused.not_allowed': 'Nu ai voie să faci această schimbare.',
  'content.refused.form': 'Formularul nu a putut fi citit. Încearcă din nou.',
  'content.refused.page': 'Pagina în întregime:',

  'content.fault.blank': 'Completează acest câmp.',
  'content.fault.too_long': 'Textul este prea lung.',
  'content.fault.too_few': 'Această listă are nevoie de mai multe elemente ca să fie publicată.',
  'content.fault.too_many': 'Această listă are prea multe elemente.',
  'content.fault.markup':
    'Șterge parantezele unghiulare: un text care arată ca un marcaj nu este acceptat.',
  'content.fault.control_character':
    'Șterge caracterul care nu poate fi păstrat aici, de exemplu un rând nou într-un câmp de un singur rând.',
  'content.fault.link':
    'Folosește o adresă care începe cu https:// sau o cale a acestui site care începe cu /.',
  'content.fault.type': 'Aceasta nu este o valoare pe care o acceptă acest bloc.',
  'content.fault.duplicate_key': 'Două blocuri sau două elemente au aceeași cheie.',
  'content.fault.position': 'O deschidere poate fi doar primul bloc al unei pagini.',
  'content.fault.too_large': 'Pagina este prea mare. Scurtează un text sau elimină un bloc.',
  'content.fault.not_ready': 'Imaginea nu este gata încă.',
  'content.fault.format': 'Nu are forma așteptată.',
  'content.fault.both':
    'Debifează căsuța sau șterge textul alternativ: o imagine este fie decorativă, fie descrisă.',
  'content.fault.invalid': 'Verifică acest câmp.',
  // docs/slices/P1-04.md, part 2: the preview, the history and the upload's answers.
  'content.done.upload': 'Imaginea a fost încărcată. Apare ca „Se pregătește” până când este gata.',
  'content.error.type':
    'Acest fișier nu este o imagine pe care site-ul o acceptă. Alege alt fișier.',
  'content.error.stale':
    'Altcineva a schimbat această ciornă după ce ai deschis-o, așa că imaginea nu a fost păstrată. Încarc-o din nou în ciorna de acum.',
  'content.error.no_draft':
    'Această pagină nu are acum o ciornă, așa că imaginea nu a fost păstrată. Deschide una, apoi încarc-o.',
  'content.error.not_found':
    'Acel bloc sau acea imagine nu mai este în ciornă, așa că imaginea nu a fost păstrată.',
  'content.error.failed': 'Imaginea nu a putut fi stocată. Încearcă din nou.',

  'content.back.editor': 'Înapoi la editor',

  'content.preview.title': 'Previzualizare: {page}',
  'content.preview.tag': 'Previzualizare',
  'content.preview.draft': 'Ciornă, salvată pe {time}.',
  'content.preview.revision': 'Versiunea {number}, publicată pe {time}.',
  'content.preview.language': 'Limba: {language}.',
  'content.preview.languages': 'Această previzualizare în fiecare limbă',
  'content.preview.draftNote':
    'Ciorna apare așa cum este salvată: un text care nu este scris încă și o imagine care încă se pregătește nu sunt afișate.',
  'content.preview.leftOut':
    'Aceste blocuri sunt lăsate deoparte din previzualizare, așa cum le-ar lăsa deoparte site-ul public:',
  'content.preview.empty': 'Nu este încă nimic de afișat pe această pagină.',

  'content.history.title': '{page}: istoric',
  'content.history.intro':
    'Fiecare versiune publicată a acestei pagini, începând cu cea mai nouă. Restaurarea unei versiuni îi copiază blocurile în ciornă, care se publică apoi ca orice ciornă. Orele sunt în UTC.',
  'content.history.restoreHint': 'Restaurarea unei versiuni deschide o ciornă cu blocurile ei.',
  'content.history.restoreAsks':
    'Această pagină are o ciornă: editorul te întreabă înainte ca o versiune restaurată s-o înlocuiască.',
  'content.history.none': 'Această pagină nu a fost publicată încă, așa că nu are versiuni.',
  'content.history.caption': 'Versiunile publicate ale paginii, începând cu cea mai nouă',
  'content.history.revision': 'Versiune',
  'content.history.published': 'Publicată',
  'content.history.actions': 'Acțiuni',
  'content.history.number': 'Versiunea {number}',
  'content.history.currentNumber': 'Versiunea {number} (actuală)',
  'content.history.preview': 'Previzualizare',
  'content.button.restore': 'Restaurează',

  // docs/slices/P1-02.md, part 2: the second-factor page, `/auth/failed` and the roles screen.
  'account.secondFactor.title': 'Al doilea pas de autentificare',
  'account.secondFactor.back': 'Înapoi la contul tău',
  'account.secondFactor.why.title': 'De ce ți se cere',
  'account.secondFactor.why.text':
    'Un rol în echipă deschide datele personale ale candidaților și ale misionarilor. Ca să folosești unul, te autentifici cu un al doilea pas pe lângă parolă: un cod dintr-o aplicație de autentificare sau o cheie de acces.',
  'account.secondFactor.why.how':
    'Când te autentifici din nou, ți se cere acest pas. Dacă contul tău nu are încă unul, pagina de autentificare te lasă mai întâi să adaugi unul, apoi te aduce înapoi aici.',
  'account.secondFactor.action': 'Autentifică-te iar',
  'account.secondFactor.actionHint': 'Rolurile tale care îl așteaptă devin active când revii.',
  'account.secondFactor.done': 'Te-ai autentificat cu al doilea pas.',
  'account.secondFactor.enrolled': 'Contul tău are al doilea pas de autentificare.',
  'account.secondFactor.activated.title': 'Roluri active acum',
  'account.secondFactor.activated.text':
    'Aceste roluri așteptau al doilea pas de autentificare. Acum sunt active:',
  'account.secondFactor.waiting.title': 'Roluri în așteptare',
  'account.secondFactor.waiting.text':
    'Aceste roluri așteaptă până te autentifici cu al doilea pas:',
  'account.secondFactor.none': 'Niciun rol al tău nu așteaptă al doilea pas de autentificare.',
  'account.secondFactor.unknown':
    'Serviciul de autentificare nu a putut fi întrebat dacă contul tău are al doilea pas. Încearcă din nou peste câteva minute.',
  'account.secondFactor.item': '{role}, {scope}',
  'account.secondFactor.scope.org': 'pentru organizație',
  'account.secondFactor.scope.season': 'pentru sezonul {name}',
  'account.secondFactor.scope.region': 'pentru regiunea {name}',
  'account.secondFactor.failed.title': 'Autentificarea nu s-a încheiat',
  'account.secondFactor.failed.text': 'Autentificarea s-a oprit înainte să intri în cont.',
  'account.secondFactor.failed.staff':
    'Rolurile în echipă au nevoie de al doilea pas de autentificare pe lângă parolă. Dacă autentificarea ți l-a cerut, autentifică-te din nou și parcurge acel pas.',
  'account.secondFactor.failed.signIn': 'Autentifică-te iar',
  'account.secondFactor.failed.link': 'Despre al doilea pas de autentificare',

  'roles.title': 'Roluri',
  'roles.intro':
    'Cine are ce rol în organizație, în regiunile și în sezoanele ei. Rolurile unui sezon se schimbă în ecranul de roluri al acelui sezon.',
  'roles.seasonTitle': 'Roluri: {season}',
  'roles.seasonIntro': 'Cine are ce rol în acest sezon.',
  'roles.seasonMissing': 'Sezonul nu a fost găsit',
  'roles.seasonMissingText': 'Nu există niciun sezon la această adresă.',
  'roles.back.season': 'Înapoi la sezon',
  'roles.grant.title': 'Acordă un rol',
  'roles.grant.intro':
    'Persoana trebuie să se fi autentificat aici o dată. Un rol în echipă așteaptă până când contul ei are al doilea pas de autentificare; persoana află prin email.',
  'roles.grant.none': 'Nu există niciun rol pe care să-l poți acorda aici.',
  'roles.stepUp.text':
    'Ca să acorzi, să schimbi sau să revoci un rol, confirmă că ești tu cu al doilea pas de autentificare. Confirmarea durează 15 minute.',
  'roles.stepUp.link': 'Confirmă că ești tu',
  'roles.field.email': 'Adresa de email',
  'roles.field.emailHint': 'Adresa cu care se autentifică persoana. Acest ecran nu o păstrează.',
  'roles.field.role': 'Rol',
  'roles.field.chooseRole': 'Alege un rol',
  'roles.field.scope': 'Unde',
  'roles.field.scopeHint': 'Locul în care se deține rolul.',
  'roles.field.end': 'Ultima zi (opțional)',
  'roles.field.endHint':
    'Rolul se încheie când se termină această zi ({zone}). Lasă câmpul gol ca rolul să nu aibă final.',
  'roles.field.endChangeHint':
    'Rolul se încheie când se termină această zi ({zone}). Golește câmpul ca să elimini finalul.',
  'roles.field.reason': 'Motiv (opțional)',
  'roles.field.reasonHint': 'Un singur rând, păstrat cu rolul și afișat în istoricul lui.',
  'roles.button.grant': 'Acordă rolul',
  'roles.button.end': 'Salvează ultima zi',
  'roles.button.revoke': 'Revocă rolul',
  'roles.revoke.hint': 'Revocarea încheie rolul acum. Rolul rămâne în istoric.',
  'roles.list.title': 'Roluri actuale',
  'roles.list.allTitle': 'Toate rolurile, cu istoric',
  'roles.list.showAll': 'Arată istoricul',
  'roles.list.showStanding': 'Arată doar rolurile actuale',
  'roles.list.empty': 'Nimeni nu are un rol aici.',
  'roles.list.since': 'De la',
  'roles.list.end': 'Final',
  'roles.list.noEnd': 'Fără final',
  'roles.list.lastDay': 'După {day} ({zone})',
  'roles.list.endsAt': '{time} ({zone})',
  'roles.list.grantedBy': 'Acordat de',
  'roles.list.reason': 'Motiv',
  'roles.list.revoked': 'Revocat',
  'roles.list.revokedBy': 'De către {name}, {time} ({zone})',
  'roles.list.toSeason': 'Schimbă-l în ecranul de roluri al sezonului {season}',
  'roles.list.toSeasonUnnamed': 'Schimbă-l în ecranul de roluri al sezonului său',
  'roles.state.active': 'Activ',
  'roles.state.waiting': 'Așteaptă al doilea pas de autentificare',
  'roles.state.revoked': 'Revocat',
  'roles.state.ended': 'Încheiat',
  'roles.person.unknown': 'Cineva pe care nu îl poți vedea',
  'roles.person.system': 'Platforma',
  'roles.scope.org': 'Toată organizația',
  'roles.scope.season': 'Sezon: {name}',
  'roles.scope.region': 'Regiune: {name}',
  'roles.scope.unknown': 'Un loc pe care nu îl poți vedea',
  'roles.role.system_admin': 'Administrator de sistem',
  'roles.role.director': 'Director',
  'roles.role.coordinator': 'Coordonator',
  'roles.role.treasurer': 'Trezorier',
  'roles.role.regional_coordinator': 'Coordonator regional',
  'roles.role.editor': 'Redactor',
  'roles.role.team_leader': 'Lider de echipă',
  'roles.role.assistant_leader': 'Lider adjunct',
  'roles.role.missionary': 'Misionar',
  'roles.role.alumni': 'Fost participant',
  'roles.role.applicant': 'Candidat',
  'roles.done.grant': 'Rolul a fost acordat și este activ.',
  'roles.done.grantWaiting':
    'Rolul a fost acordat. Așteaptă până când persoana adaugă al doilea pas de autentificare, iar ea a primit un email despre asta.',
  'roles.done.grantUnsent':
    'Rolul a fost acordat. Așteaptă până când persoana adaugă al doilea pas de autentificare, dar emailul despre asta nu a putut fi trimis: spune-i tu.',
  'roles.done.end': 'Finalul rolului a fost salvat.',
  'roles.done.revoke': 'Rolul a fost revocat. Rămâne în istoric.',
  'roles.refused.invalid': 'Nu s-a schimbat nimic. Verifică câmpurile de mai jos.',
  'roles.refused.form': 'Formularul nu a putut fi citit. Nu s-a schimbat nimic. Încearcă din nou.',
  'roles.refused.notFound': 'Acest rol nu este în acest ecran. Nu s-a schimbat nimic.',
  'roles.refused.alreadyHeld':
    'Persoana are deja acest rol aici sau rolul o așteaptă. Ca să dureze mai mult, schimbă-i finalul.',
  'roles.refused.lastSystemAdmin':
    'Trebuie să rămână cel puțin un administrator de sistem fără final. Nu s-a schimbat nimic.',
  'roles.refused.ended':
    'Acest rol s-a încheiat sau a fost revocat și nu se mai schimbă. Ca să-l dai din nou, acordă-l ca rol nou.',
  'roles.refused.self': 'Nimeni nu acordă, nu schimbă și nu revocă un rol al său.',
  'roles.refused.automatic': 'Acest rol decurge din altceva și nu se acordă niciodată manual.',
  'roles.refused.notInTable':
    'Rolurile tale nu îți permit să acorzi, să schimbi sau să revoci acest rol aici.',
  'roles.refused.scopeNotStored': 'Încă nu se pot acorda roluri în acest fel de loc.',
  'roles.refused.secondFactor':
    'Pentru asta e nevoie de o sesiune cu al doilea pas de autentificare. Autentifică-te din nou cu el, apoi încearcă din nou.',
  'roles.fault.email': 'Scrie o adresă de email.',
  'roles.fault.notFound': 'Nu există exact un cont cu acest email. Verifică adresa cu persoana.',
  'roles.fault.personUnknown':
    'Acest cont nu s-a autentificat niciodată aici. Roagă persoana să se autentifice o dată, apoi acordă rolul.',
  'roles.fault.role': 'Alege unul dintre rolurile din listă.',
  'roles.fault.scope': 'Alege un loc în care se poate deține acest rol.',
  'roles.fault.day': 'Scrie ziua ca dată.',
  'roles.fault.end': 'Alege o zi care nu s-a terminat încă.',
  'roles.fault.reason': 'Păstrează motivul pe un singur rând, de cel mult 500 de caractere.',
  // docs/slices/P1-08.md, part 2: the administration of the resources.
  'resources.admin.language.en': 'Engleză',
  'resources.admin.language.ro': 'Română',
  'resources.admin.language.es': 'Spaniolă',
  'resources.admin.marker.missing': 'Lipsește: {language}',
  'resources.admin.fault.invalid': 'Verifică acest câmp.',

  'resources.admin.list.title': 'Resurse',
  'resources.admin.list.intro':
    'Lecțiile, cântecele, documentele de planificare și jocurile site-ului public. Deschide o resursă ca s-o modifici și s-o publici.',
  'resources.admin.list.empty': 'Nu există încă nicio resursă. Creeaz-o pe prima.',
  'resources.admin.list.nothing': 'Nicio resursă nu corespunde acestor filtre.',
  'resources.admin.list.noMoves':
    'Ca să schimbi ordinea, arată toate sezoanele și resursele publicate sau nu: o resursă se mută printre toate cele de tipul ei.',
  'resources.admin.list.resource': 'Resursă',
  'resources.admin.list.languages': 'Limbi',
  'resources.admin.list.noItem': 'Niciuna încă',
  'resources.admin.list.order': 'Ordine',
  'resources.admin.filter.name': 'Filtrează resursele',
  'resources.admin.filter.season': 'Sezon',
  'resources.admin.filter.published': 'Stare',
  'resources.admin.filter.either': 'Publicate sau nu',
  'resources.admin.filter.clear': 'Arată toate resursele',
  'resources.admin.season.none': 'Niciun sezon',
  'resources.admin.season.draft': 'nu apare până când nu este anunțat',
  'resources.admin.state.published': 'Publicată',
  'resources.admin.state.unpublished': 'Nepublicată',

  'resources.admin.new.title': 'Resursă nouă',
  'resources.admin.new.intro':
    'O resursă nouă nu este publicată. Fișierele, linkurile și sezoanele ei se adaugă pe pagina ei.',
  'resources.admin.page.title': 'Resursă: {name}',
  'resources.admin.page.back': 'Toate resursele',
  'resources.admin.page.missing': 'Nu există o astfel de resursă.',

  'resources.admin.kind.choose': 'Alege un tip',
  'resources.admin.kind.lesson': 'Lecție',
  'resources.admin.kind.song': 'Cântec',
  'resources.admin.kind.planning': 'Document de planificare',
  'resources.admin.kind.game': 'Joc',
  'resources.admin.kind.support_letter': 'Scrisoare de susținere',

  'resources.admin.section.publication': 'Publicare',
  'resources.admin.section.texts': 'Tip, titlu și descriere',
  'resources.admin.section.delete': 'Șterge această resursă',
  'resources.admin.publication.published': 'Publicată pe {time}.',
  'resources.admin.publication.unpublished': 'Nepublicată: o vede doar echipa.',
  'resources.admin.publication.needsItem': 'Adaugă mai jos un PDF sau un link, apoi public-o.',
  'resources.admin.publication.needsSeason':
    'Toate sezoanele ei sunt ciorne. Poate fi publicată după ce unul dintre ele este anunțat, cu un alt sezon deja anunțat sau fără niciun sezon.',

  'resources.admin.field.kind': 'Tip',
  'resources.admin.field.title': 'Titlu',
  'resources.admin.field.description': 'Descriere',
  'resources.admin.field.seasons': 'Sezoane',
  'resources.admin.field.items': 'PDF-uri și linkuri',
  'resources.admin.field.url': 'Adresa linkului',
  'resources.admin.field.file': 'Fișier PDF',
  'resources.admin.field.locale': 'Limbă',
  'resources.admin.field.form': 'Formular',

  'resources.admin.hint.kind': 'O resursă mutată la alt tip ajunge ultima dintre cele de acel tip.',
  'resources.admin.hint.title':
    'Numărul de caractere: cel mult {max} în fiecare limbă. Titlul în engleză este necesar.',
  'resources.admin.hint.description':
    'Opțional. Numărul de caractere: cel mult {max} în fiecare limbă. Dacă scrii o descriere, cea în engleză este necesară.',
  'resources.admin.seasons.legend': 'Sezoanele din care face parte această resursă',
  'resources.admin.seasons.empty': 'Nu există încă niciun sezon.',
  'resources.admin.hint.seasons':
    'Pagina publică afișează resursa la fiecare dintre ele. Fără niciun sezon, resursa apare doar la „Toate sezoanele”.',
  'resources.admin.hint.items':
    'Câte un element pentru fiecare limbă: un PDF sau un link. O resursă are nevoie de cel puțin unul ca să fie publicată.',
  'resources.admin.hint.url':
    'O adresă care începe cu https:// sau o cale a site-ului public care începe cu /.',
  'resources.admin.hint.file': 'Un PDF de cel mult 20 MB.',
  'resources.admin.hint.replacePdf':
    'Un PDF de cel mult 20 MB. Ia locul PDF-ului de mai sus, care se șterge.',
  'resources.admin.hint.replaceLink': 'Un PDF de cel mult 20 MB. Ia locul linkului de mai sus.',
  'resources.admin.hint.unpublish':
    'Retragerea scoate resursa și PDF-urile ei de pe site-ul public. Resursa poate fi publicată din nou.',
  'resources.admin.hint.delete':
    'Resursa, textele și PDF-urile ei se șterg definitiv. Înainte, ți se cere încă o confirmare.',
  'resources.admin.item.none': 'Niciun PDF și niciun link încă.',
  'resources.admin.item.last':
    'Singurul element al unei resurse publicate rămâne. Ca să-l elimini, retrage mai întâi resursa sau adaugă altă limbă.',

  'resources.admin.confirm.removePdf':
    'Elimini acest PDF ({language})? Fișierul se șterge definitiv.',
  'resources.admin.confirm.delete':
    'Ștergi „{name}”? Textele, linkurile și PDF-urile ei se șterg definitiv.',
  'resources.admin.confirm.keepPdf': 'Păstrează PDF-ul',
  'resources.admin.confirm.keepResource': 'Păstrează resursa',

  'resources.admin.button.new': 'Resursă nouă',
  'resources.admin.button.create': 'Creează resursa',
  'resources.admin.button.filter': 'Aplică filtrele',
  'resources.admin.button.up': 'Mută în sus',
  'resources.admin.button.down': 'Mută în jos',
  'resources.admin.button.save': 'Salvează textele',
  'resources.admin.button.seasons': 'Salvează sezoanele',
  'resources.admin.button.link': 'Salvează linkul',
  'resources.admin.button.upload': 'Încarcă PDF-ul',
  'resources.admin.button.removePdf': 'Elimină PDF-ul',
  'resources.admin.button.removeLink': 'Elimină linkul',
  'resources.admin.button.publish': 'Publică',
  'resources.admin.button.unpublish': 'Retrage',
  'resources.admin.button.delete': 'Șterge resursa',

  'resources.admin.done.create': 'Resursa a fost creată.',
  'resources.admin.done.move': 'Resursa a fost mutată.',
  'resources.admin.done.save': 'Tipul, titlul și descrierea au fost salvate.',
  'resources.admin.done.seasons': 'Sezoanele au fost salvate.',
  'resources.admin.done.link.set': 'Linkul a fost salvat.',
  'resources.admin.done.upload': 'PDF-ul a fost încărcat.',
  'resources.admin.done.item.remove': 'Elementul a fost eliminat.',
  'resources.admin.done.publish': 'Resursa a fost publicată.',
  'resources.admin.done.unpublish': 'Resursa a fost retrasă de pe site-ul public.',
  'resources.admin.done.delete': 'Resursa a fost ștearsă.',

  'resources.admin.error.type': 'Acest fișier nu este un PDF. Alege alt fișier.',
  'resources.admin.error.stale':
    'Altcineva a schimbat această resursă după ce ai deschis-o, așa că PDF-ul nu a fost păstrat. Încarcă-l din nou în resursa de acum.',
  'resources.admin.error.not_found':
    'Nu există o astfel de resursă sau limbă, așa că PDF-ul nu a fost păstrat.',
  'resources.admin.error.failed': 'PDF-ul nu a putut fi stocat. Încearcă din nou.',

  'resources.admin.refused.invalid': 'Nu s-a schimbat nimic. Câmpurile de verificat:',
  'resources.admin.refused.stale':
    'Altcineva a schimbat între timp această resursă. Iat-o așa cum este acum: fă din nou schimbarea.',
  'resources.admin.refused.not_ready':
    'Un PDF al acestei resurse nu este gata, așa că nu s-a schimbat nimic. Încearcă din nou peste puțin timp sau încarcă din nou PDF-ul.',
  'resources.admin.refused.not_visible':
    'Nu s-a schimbat nimic: o resursă publicată trebuie să aibă un sezon anunțat sau să nu aibă niciun sezon. Schimbă-i sezoanele sau așteaptă până când unul este anunțat.',
  'resources.admin.refused.published':
    'O resursă publicată nu se șterge. Retrage-o mai întâi, apoi șterge-o.',
  'resources.admin.refused.not_found':
    'Nu există o astfel de resursă sau un astfel de element. Nu s-a schimbat nimic.',
  'resources.admin.refused.not_allowed': 'Nu ai voie să faci această schimbare.',
  'resources.admin.refused.form':
    'Formularul nu a putut fi citit. Nu s-a schimbat nimic. Încearcă din nou.',

  'resources.admin.fault.blank': 'Completează acest câmp.',
  'resources.admin.fault.too_long': 'Textul este prea lung.',
  'resources.admin.fault.format': 'Nu are forma așteptată.',
  'resources.admin.fault.unknown': 'Alege unul dintre tipurile din listă.',
  'resources.admin.fault.too_many': 'O resursă face parte din cel mult 20 de sezoane.',
  'resources.admin.fault.repeated': 'Un sezon apare de două ori.',
  'resources.admin.fault.markup':
    'Șterge parantezele unghiulare: un text care arată ca un marcaj nu este acceptat.',
  'resources.admin.fault.control_character': 'Șterge caracterul care nu poate fi păstrat aici.',
  'resources.admin.fault.link':
    'Folosește o adresă care începe cu https:// sau o cale a site-ului public care începe cu /.',
  'resources.admin.fault.pdf':
    'Elimină PDF-ul pentru această limbă înainte să salvezi un link pentru ea.',
  'resources.admin.fault.items':
    'O resursă are nevoie de cel puțin un PDF sau un link ca să fie publicată. Adaugă mai întâi unul.',
  // docs/slices/P1-09.md, part 2: the inbox.
  'inbox.language.en': 'Engleză',
  'inbox.language.ro': 'Română',
  'inbox.language.es': 'Spaniolă',
  'inbox.marker.missing': 'Lipsește: {language}',
  'inbox.fault.invalid': 'Verifică acest câmp.',
  'inbox.title': 'Căsuța de mesaje',
  'inbox.intro':
    'Mesaje din formularul de contact și propuneri de locații pentru o misiune, cele mai noi primele.',
  'inbox.toRoutes': 'Cine primește mesajele',
  'inbox.back': 'Înapoi la căsuța de mesaje',
  'inbox.person.former': 'Fost membru al echipei',
  'inbox.person.nobody': 'Nimeni',
  'inbox.kind.message': 'Mesaj',
  'inbox.kind.location': 'Propunere de locație',
  'inbox.status.new': 'Nou',
  'inbox.status.open': 'Deschis',
  'inbox.status.closed': 'Închis',
  'inbox.status.spam': 'Spam',
  'inbox.filter.title': 'Filtre',
  'inbox.filter.status': 'Stare',
  'inbox.filter.kind': 'Tip',
  'inbox.filter.assignee': 'Responsabil',
  'inbox.filter.any': 'Oricare',
  'inbox.filter.anyone': 'Oricine sau nimeni',
  'inbox.filter.me': 'Eu',
  'inbox.filter.spam': 'Arată doar mesajele marcate ca spam',
  'inbox.filter.clear': 'Arată toate mesajele',
  'inbox.button.filter': 'Aplică filtrele',
  'inbox.list.caption': 'Mesajele de la {from} la {to} din {total}',
  'inbox.list.sender': 'De la',
  'inbox.list.message': 'Fragment',
  'inbox.list.addressed': 'Destinatar',
  'inbox.list.status': 'Stare',
  'inbox.list.assignee': 'Responsabil',
  'inbox.list.replies': 'Răspunsuri',
  'inbox.list.received': 'Primit',
  'inbox.list.pages': 'Paginile căsuței de mesaje',
  'inbox.list.next': 'Mesaje mai vechi',
  'inbox.list.previous': 'Mesaje mai noi',
  'inbox.empty.title': 'Căsuța de mesaje este încă goală',
  'inbox.empty.text':
    'Aici ajunge ce trimite un vizitator prin formularul de contact sau prin formularul care propune o locație.',
  'inbox.empty.filteredTitle': 'Niciun rezultat',
  'inbox.empty.filteredText':
    'Niciun mesaj nu corespunde acestor filtre sau această pagină a listei este goală.',
  // The page of one message.
  'inbox.message.title': 'Mesaj de la {name}',
  'inbox.message.titleLocation': 'Propunere de la {name}',
  'inbox.message.assigned': 'Responsabil: {name}.',
  'inbox.message.assignedFormer': 'Responsabil: un fost membru al echipei.',
  'inbox.message.unassigned': 'Fără responsabil.',
  'inbox.message.sent': 'Ce s-a trimis',
  'inbox.message.name': 'Nume',
  'inbox.message.email': 'Adresa de email',
  'inbox.message.phone': 'Număr de telefon',
  'inbox.message.kind': 'Tip',
  'inbox.message.route': 'Trimis către',
  'inbox.message.language': 'Limbă',
  'inbox.message.received': 'Primit',
  'inbox.message.updated': 'Ultima schimbare',
  'inbox.message.spam': 'Marcat ca spam',
  'inbox.message.spamBy': '{name}, {time}',
  'inbox.message.text': 'Text',
  'inbox.thread.title': 'Răspunsuri',
  'inbox.thread.empty': 'Nimeni nu a răspuns încă.',
  'inbox.reply.title': 'Răspunde',
  'inbox.reply.to': 'Răspunsul pleacă prin email la {email}. Limba: {language}.',
  'inbox.reply.body': 'Răspunsul tău',
  'inbox.reply.hint':
    'Lasă un rând gol între paragrafe: cel mult 8 paragrafe, fiecare de cel mult 1.000 de caractere.',
  'inbox.reply.closed': 'Acest mesaj este închis. Redeschide-l ca să răspunzi.',
  'inbox.reply.spam':
    'Acest mesaj este marcat ca spam. Elimină marcajul și redeschide mesajul ca să răspunzi.',
  'inbox.reply.unsent': 'Răspunsul tău, netrimis',
  'inbox.reply.unsentHint':
    'Copiază textul dacă mai ai nevoie de el: această pagină nu îl păstrează.',
  'inbox.handle.title': 'Ocupă-te de mesaj',
  'inbox.handle.status': 'Stare',
  'inbox.handle.assignee': 'Responsabil',
  'inbox.handle.assigneeHint': 'În listă apar doar cei care pot citi deja acest mesaj.',
  'inbox.handle.spam': 'Spam',
  'inbox.handle.spamHint': 'Marcarea ca spam închide mesajul și îl scoate din listă.',
  'inbox.handle.notSpamHint': 'Fără marcaj, mesajul revine în listă, tot închis.',
  'inbox.handle.spamFirst': 'Elimină marcajul de spam înainte să redeschizi mesajul.',
  'inbox.button.open': 'Marchează deschis',
  'inbox.button.close': 'Închide mesajul',
  'inbox.button.reopen': 'Redeschide mesajul',
  'inbox.button.assign': 'Atribuie mesajul',
  'inbox.button.spam': 'Marchează ca spam',
  'inbox.button.notSpam': 'Nu este spam',
  'inbox.button.reply': 'Trimite răspunsul',
  'inbox.notFound.title': 'Nu există un astfel de mesaj',
  'inbox.notFound.text': 'La această adresă nu este niciun mesaj pe care să-l poți citi.',
  'inbox.done.status': 'Starea a fost schimbată.',
  'inbox.done.assign': 'Atribuirea a fost salvată.',
  'inbox.done.spam': 'Marcajul de spam a fost schimbat.',
  'inbox.done.reply': 'Răspunsul este pe drum, prin email.',
  // The routes of the contact form.
  'inbox.routes.title': 'Cine primește mesajele',
  'inbox.routes.intro':
    'Opțiunile formularului de contact, fiecare cu persoana sau rolul căruia îi sunt adresate mesajele ei.',
  'inbox.routes.later':
    'O schimbare contează pentru mesajele care sosesc după ea. Nu mută niciun mesaj deja trimis.',
  'inbox.routes.builtIn': 'A platformei',
  'inbox.routes.builtInHint':
    'Această rută face parte din platformă și rămâne. Cu eticheta goală, site-ul arată propriile cuvinte.',
  'inbox.routes.key': 'Cheie',
  'inbox.routes.keyHint':
    'Litere mici, cifre și liniuțe de subliniere, începând cu o literă. Nu se mai poate schimba după salvare.',
  'inbox.routes.label': 'Etichetă',
  'inbox.routes.addressee': 'Destinatar',
  'inbox.routes.choose': 'Alege o persoană sau un rol',
  'inbox.routes.people': 'Persoane',
  'inbox.routes.roles': 'Roluri',
  'inbox.routes.lapsed': '{name} nu mai poate primi mesaje. Alege alt destinatar.',
  'inbox.routes.lapsedFormer':
    'Un fost membru al echipei nu mai poate primi mesaje. Alege alt destinatar.',
  'inbox.routes.listed': 'Apare în formularul de contact',
  'inbox.routes.alwaysListed': 'Apare mereu: un formular cu o singură opțiune trimite aici.',
  'inbox.routes.neverListed':
    'Nu apare niciodată în formularul de contact: aici ajunge fiecare propunere de locație.',
  'inbox.routes.position': 'Poziție',
  'inbox.routes.positionHint': 'Un număr întreg de la 0 la 99. Cel mai mic apare primul.',
  'inbox.routes.add': 'Adaugă o rută',
  'inbox.routes.confirm': 'Elimini ruta {name}?',
  'inbox.routes.keep': 'Păstrează ruta',
  'inbox.button.addRoute': 'Adaugă ruta',
  'inbox.button.saveRoute': 'Salvează ruta',
  'inbox.button.removeRoute': 'Elimină ruta',
  'inbox.done.add': 'Ruta a fost adăugată.',
  'inbox.done.save': 'Ruta a fost salvată.',
  'inbox.done.remove': 'Ruta a fost eliminată.',
  // A refused action, and the fault beside a field.
  'inbox.refused.invalid': 'Unele câmpuri trebuie verificate.',
  'inbox.refused.form': 'Formularul nu a putut fi citit. Încearcă din nou.',
  'inbox.refused.transition': 'Mesajul nu poate trece în acea stare din starea în care este.',
  'inbox.refused.spam':
    'Acest mesaj este marcat ca spam. Elimină mai întâi marcajul și redeschide mesajul.',
  'inbox.refused.closed': 'Acest mesaj este închis. Redeschide-l mai întâi.',
  'inbox.refused.stale':
    'Mesajul s-a schimbat după ce l-ai deschis, așa că nu s-a salvat nimic. Apare aici așa cum este acum.',
  'inbox.refused.replyStale':
    'Răspunsurile sau starea s-au schimbat după ce ai deschis acest mesaj, așa că răspunsul tău nu a fost trimis. Textul tău a rămas aici: citește ce este nou, apoi hotărăște.',
  'inbox.refused.unsent':
    'Răspunsul nu a putut fi trimis și nu s-a salvat nimic. Textul tău a rămas aici. Încearcă din nou mai târziu.',
  'inbox.refused.unsure':
    'Ceva nu a mers la trimiterea răspunsului, iar mesajul s-a schimbat între timp. Dacă răspunsul tău apare printre răspunsurile de mai jos, a fost trimis: nu îl trimite din nou.',
  'inbox.refused.routeStale':
    'Ruta s-a schimbat după ce ai deschis-o, așa că nu s-a salvat nimic. Apare aici așa cum este acum.',
  'inbox.refused.routeInUse':
    'Prin această rută s-au trimis mesaje, așa că rămâne. O poți scoate din formularul de contact.',
  'inbox.refused.routeBuiltIn': 'O rută a platformei nu se elimină.',
  'inbox.refused.routeNotFound': 'Nu există o astfel de rută.',
  'inbox.refused.notAllowed': 'Nu ai voie să schimbi rutele.',
  'inbox.fault.body':
    'Scrie între 1 și 8 paragrafe, fiecare de cel mult 1.000 de caractere, cu un rând gol între ele și fără caractere speciale sau invizibile.',
  'inbox.fault.assignee': 'Alege pe cineva care poate citi acest mesaj sau opțiunea „Nimeni”.',
  'inbox.fault.key':
    'Folosește cel mult 40 de litere mici, cifre și liniuțe de subliniere, începând cu o literă.',
  'inbox.fault.exists': 'O altă rută are deja această cheie.',
  'inbox.fault.label':
    'Scrie eticheta în engleză: un singur rând de cel mult 60 de caractere, fără paranteze unghiulare.',
  'inbox.fault.translation':
    'Păstrează eticheta pe un singur rând de cel mult 60 de caractere, fără paranteze unghiulare.',
  'inbox.fault.addressee': 'Alege o persoană sau un rol care poate citi căsuța de mesaje.',
  'inbox.fault.listed': 'Această rută nu apare niciodată în formularul de contact.',
  'inbox.fault.unlisted': 'Această rută apare mereu în formularul de contact.',
  'inbox.fault.position': 'Scrie un număr întreg de la 0 la 99.',
  // docs/slices/P1-11.md, part 2: the builder of a season's questions.
  'questions.language.en': 'Engleză',
  'questions.language.ro': 'Română',
  'questions.language.es': 'Spaniolă',
  'questions.marker.missing': 'Lipsește: {language}',
  'questions.fault.invalid': 'Verifică acest câmp.',

  'questions.type.short_text': 'Text scurt',
  'questions.type.long_text': 'Text lung',
  'questions.type.single_choice': 'Alegere unică',
  'questions.type.multiple_choice': 'Alegere multiplă',
  'questions.type.number': 'Număr',
  'questions.type.date': 'Dată',
  'questions.type.yes_no': 'Da sau nu',
  'questions.type.rating': 'Scară de evaluare',
  'questions.type.file': 'Fișier',

  'questions.page.link': 'Întrebările formularului',
  'questions.page.title': 'Întrebările formularului: {name}',
  'questions.page.back': 'Înapoi la sezon',

  'questions.open.first': 'Nicio întrebare încă',
  'questions.open.firstText':
    'Formularul de înscriere are întrebările lui fixe. Adaugă aici ce întreabă doar acest sezon: întrebările rămân într-o ciornă până când o publici.',
  'questions.open.title': 'Versiunea {number} este publicată',
  'questions.open.text':
    'Candidații răspund la această versiune. Ca să modifici întrebările, deschide o ciornă: ea pornește cu aceleași întrebări și devine o versiune nouă când o publici.',
  'questions.open.read': 'Citește versiunea {number} (întrebări: {count})',

  'questions.draft.title': 'Ciorna versiunii {number}',
  'questions.draft.saved': 'Salvată pe {time}. Candidații nu văd ciornele.',
  'questions.draft.unchanged': 'Întrebările sunt aceleași ca în versiunea {number}.',
  'questions.draft.unchangedFirst':
    'Ciorna nu are întrebări. Publicată așa, ea spune că acest sezon nu întreabă nimic în plus.',
  'questions.draft.missing': 'Traduceri care lipsesc: română {ro}, spaniolă {es}.',
  'questions.draft.noneMissing': 'Nu lipsește nicio traducere.',
  'questions.draft.previews': 'Previzualizările ciornei',
  'questions.draft.preview': 'Previzualizare: {language}',
  'questions.draft.questions': 'Întrebări',
  'questions.draft.empty': 'Ciorna nu are nicio întrebare. Adaug-o pe prima.',

  'questions.card.heading': 'Întrebarea {place}: {type}',

  'questions.add.title': 'Adaugă o întrebare',
  'questions.add.full': 'Formularul are numărul maxim de întrebări: {max}.',
  'questions.add.type': 'Tipul: {type}.',
  'questions.add.other': 'Alege alt tip',
  'questions.add.next':
    'După ce adaugi întrebarea, stabilești pe cardul ei indicația, dacă răspunsul este obligatoriu și restul.',

  'questions.field.type': 'Tipul întrebării',
  'questions.field.label': 'Întrebare',
  'questions.field.hint': 'Indicație',
  'questions.field.required': 'Răspunsul este obligatoriu',
  'questions.field.class': 'Răspuns sensibil',
  'questions.field.options': 'Opțiuni',
  'questions.field.maxLength': 'Lungimea maximă a răspunsului, în caractere',
  'questions.field.minSelected': 'Numărul minim de opțiuni de ales',
  'questions.field.maxSelected': 'Numărul maxim de opțiuni de ales',
  'questions.field.min': 'Cel mai mic număr',
  'questions.field.max': 'Cel mai mare număr',
  'questions.field.min.date': 'Cea mai timpurie dată',
  'questions.field.max.date': 'Cea mai târzie dată',
  'questions.field.integer': 'Doar numere întregi',
  'questions.field.scale': 'Treptele scării de evaluare',
  'questions.field.kinds': 'Fișiere care se pot atașa',
  'questions.field.kinds.image': 'O imagine',
  'questions.field.kinds.pdf': 'Un PDF',

  'questions.option.heading': 'Opțiunea {number}',
  'questions.option.new': 'Opțiunea {number} (nouă)',
  'questions.option.place': 'Poziția opțiunii {number}',
  'questions.option.remove': 'Elimină opțiunea {number} la salvarea întrebării',

  'questions.hint.hint':
    'Un rând sub întrebare, care îi ajută pe oameni să răspundă. Poate rămâne gol.',
  'questions.hint.class':
    'Pentru sănătate, credință, familie și alte subiecte personale. Răspunsul este păstrat separat de celelalte, pentru puținele persoane care au voie să-l citească.',
  'questions.hint.options':
    'Numărul de opțiuni: între {min} și {max}. Numărul de caractere al fiecărei opțiuni: cel mult {length} în fiecare limbă. Opțiunile lăsate goale nu sunt adăugate.',
  'questions.hint.place': 'Ca să muți o opțiune, schimbă-i poziția și salvează întrebarea.',
  'questions.hint.maxLength': 'Un număr întreg de la 1 la {max}.',
  'questions.hint.selected': 'Lasă câmpul gol dacă nu vrei o limită.',
  'questions.hint.bound': 'Lasă câmpul gol dacă nu vrei o limită.',

  'questions.setting.maxLength': 'Lungimea maximă a răspunsului, în caractere: {max}',
  'questions.setting.minSelected': 'Numărul minim de opțiuni de ales: {min}',
  'questions.setting.maxSelected': 'Numărul maxim de opțiuni de ales: {max}',
  'questions.setting.integer': 'Doar numere întregi',
  'questions.setting.decimal': 'Se acceptă și zecimale',
  'questions.setting.min': 'Cel mai mic număr: {min}',
  'questions.setting.max': 'Cel mai mare număr: {max}',
  'questions.setting.min.date': 'Cea mai timpurie dată: {min}',
  'questions.setting.max.date': 'Cea mai târzie dată: {max}',
  'questions.setting.scale': 'De la 1 la {scale}',

  'questions.fact.required': 'Răspuns obligatoriu',
  'questions.fact.optional': 'Răspuns opțional',
  'questions.fact.settings': 'Setări',

  'questions.versions.title': 'Versiuni',
  'questions.versions.none': 'Nicio versiune nu a fost publicată încă.',
  'questions.versions.number': 'Versiunea {number}',
  'questions.versions.draft': 'Ciornă',
  'questions.versions.current': 'Actuală',
  'questions.versions.published': 'Publicată pe {time}',
  'questions.versions.preview': 'Previzualizează versiunea {number}',

  'questions.version.title': 'Versiunea {number} a întrebărilor: {name}',
  'questions.version.draftSaved': 'Versiunea {number}, o ciornă salvată pe {time}.',
  'questions.version.publishedAt': 'Versiunea {number}, publicată pe {time}.',
  'questions.version.previews': 'Previzualizările acestei versiuni',
  'questions.version.empty': 'Această versiune nu are întrebări.',
  'questions.version.back': 'Toate întrebările și versiunile',
  'questions.version.notFound': 'Nu există o astfel de versiune a întrebărilor.',

  'questions.preview.title': 'Previzualizarea întrebărilor: {name}',
  'questions.preview.tag': 'Previzualizare',
  'questions.preview.language':
    'Limba: {language}. Nimic din ce scrii aici nu este trimis sau păstrat.',
  'questions.preview.languages': 'Această previzualizare în fiecare limbă',
  'questions.preview.missing': 'Texte fără traducere, afișate în engleză: {count}.',
  'questions.preview.toVersion': 'Citește această versiune',
  'questions.preview.complete':
    'Aceste răspunsuri ar putea fi trimise: nu lipsește nimic și fiecare răspuns se potrivește cu întrebarea lui.',

  'questions.confirm.publish': 'Publici versiunea {number}?',
  'questions.confirm.publishText':
    'Întrebările publicate nu mai pot fi schimbate. O modificare ulterioară creează o versiune nouă.',
  'questions.confirm.missing':
    'Aceste traduceri lipsesc. Cine citește în acele limbi vede textul în engleză:',
  'questions.confirm.discard': 'Renunți la ciornă?',
  'questions.confirm.discardText':
    'Schimbările ei se pierd. Candidații răspund în continuare la versiunea {number}.',
  'questions.confirm.discardFirst': 'Întrebările ei se pierd.',
  'questions.confirm.keep': 'Păstrează ciorna',

  'questions.button.open-draft': 'Deschide o ciornă',
  'questions.button.choose': 'Continuă',
  'questions.button.add': 'Adaugă întrebarea',
  'questions.button.save': 'Salvează',
  'questions.button.up': 'Mută în sus',
  'questions.button.down': 'Mută în jos',
  'questions.button.remove': 'Elimină întrebarea',
  'questions.button.discard': 'Renunță la ciornă',
  'questions.button.publish': 'Publică',
  'questions.button.check': 'Verifică',

  'questions.done.open-draft': 'Ciorna a fost deschisă.',
  'questions.done.add': 'Întrebarea a fost adăugată.',
  'questions.done.update': 'Întrebarea a fost salvată.',
  'questions.done.move': 'Întrebarea a fost mutată.',
  'questions.done.remove': 'Întrebarea a fost eliminată.',
  'questions.done.discard': 'S-a renunțat la ciornă.',
  'questions.done.publish': 'Întrebările au fost publicate.',

  'questions.refused.invalid': 'Unele câmpuri trebuie verificate.',
  'questions.refused.stale':
    'Altcineva a schimbat între timp această ciornă. Iat-o așa cum este acum: fă din nou schimbarea.',
  'questions.refused.not_a_draft':
    'Acea versiune este publicată, iar o versiune publicată nu se mai schimbă. Deschide o ciornă ca să modifici întrebările.',
  'questions.refused.archived':
    'Acest sezon este arhivat, așa că întrebările lui pot fi citite, dar nu și schimbate.',
  'questions.refused.not_found': 'Acea întrebare sau acea ciornă nu mai este aici.',
  'questions.refused.not_allowed': 'Nu ai voie să faci această schimbare.',
  'questions.refused.form': 'Formularul nu a putut fi citit. Încearcă din nou.',
  'questions.refused.whole': 'Formularul în întregime',

  'questions.fault.blank': 'Completează acest câmp.',
  'questions.fault.too_long': 'Textul este prea lung.',
  'questions.fault.markup': 'Pune un spațiu după fiecare semn < sau șterge-l.',
  'questions.fault.control_character':
    'Șterge caracterul care nu poate fi păstrat aici, de exemplu un tabulator sau un caracter invizibil.',
  'questions.fault.whole': 'Scrie un număr întreg, cu cifre.',
  'questions.fault.place': 'Scrie un număr întreg, cu cifre. Prima poziție este 1.',
  'questions.fault.selected':
    'Scrie un număr întreg de la 1 la 30, cu cifre, sau lasă câmpul gol dacă nu vrei o limită.',
  'questions.fault.number': 'Scrie un număr cu cifre, de exemplu 12 sau 2,5.',
  'questions.fault.date': 'Scrie o dată care există.',
  'questions.fault.out_of_range': 'Valoarea este în afara limitelor acestei setări.',
  'questions.fault.above_max':
    'Această limită o depășește pe cealaltă: micșoreaz-o sau mărește-o pe cealaltă.',
  'questions.fault.above_option_count': 'Întrebarea nu are atâtea opțiuni.',
  'questions.fault.not_integer':
    'Numărul are zecimale, iar întrebarea acceptă doar numere întregi.',
  'questions.fault.option_count': 'Scrie cel puțin 2 opțiuni și cel mult 30.',
  'questions.fault.kinds': 'Alege cel puțin un tip de fișier.',
  'questions.fault.question_count': 'Formularul are prea multe întrebări.',
  'questions.fault.too_large':
    'Întrebările, luate împreună, sunt prea mari. Scurtează un text sau elimină o întrebare.',
  'questions.fault.format': 'Nu are forma așteptată.',
  // docs/slices/P1-12.md, part 3: the steps
  'applyPage.title': 'Înscrie-te',
  'applyPage.progress': 'Pasul {step} din {total}: {name}',
  'applyPage.steps': 'Pașii înscrierii',
  'applyPage.stepSaved': 'Salvat',
  'applyPage.savedMark': 'Ciornă salvată',
  'applyPage.first':
    'Răspunsurile tale se salvează de fiecare dată când continui, așa că te poți opri și poți reveni de pe orice dispozitiv. Ca să începi, sunt necesare doar prenumele și numele de familie; restul îl poți lăsa gol acum și îl poți completa mai târziu.',
  'applyPage.needed':
    'Poți lăsa acum câmpuri goale și le poți completa mai târziu. Ca să îți trimiți înscrierea, răspunde la tot ce nu este marcat ca opțional.',
  'applyPage.editing':
    'Schimbi un răspuns din înscrierea pe care ai trimis-o deja. Tot ce nu este marcat ca opțional trebuie să rămână completat.',
  'applyPage.group.pastor': 'Datele de contact ale pastorului tău',
  'applyPage.group.emergency': 'Persoana de contact în caz de urgență',
  'applyPage.guardian.next':
    'Când îți trimiți înscrierea, îi cerem acordul: prin email, dacă ai scris adresa sa de email, altfel echipa i-l cere la telefon sau pe hârtie.',
  'applyPage.guardian.sent':
    'Când salvezi aceste date, îi cerem acordul: prin email, dacă ai scris adresa sa de email, altfel echipa i-l cere la telefon sau pe hârtie.',
  'applyPage.guardian.again':
    'Salvarea datelor noi nu trimite niciun email. După ce salvezi, apasă „{button}” pe pagina înscrierii tale, iar cererea ajunge la noua adresă.',
  'applyPage.part':
    'Unele dintre aceste date au fost salvate pe {date}, dar nu toate cele necesare. Nu mai sunt afișate: scrie-le din nou pe toate.',
  'applyPage.choose.code': 'Alege o țară',
  'applyPage.choose.residence': 'Aceeași țară ca a numărului meu de telefon',
  'applyPage.child.title': 'Copilul {number}',
  'applyPage.child.field': '{field} (copilul {number})',
  'applyPage.child.add': 'Adaugă încă un copil',
  'applyPage.child.remove': 'Elimină acest copil din listă când continui',
  'applyPage.consent.privacy.title': 'Nota de confidențialitate',
  'applyPage.consent.privacy': 'Citește nota de confidențialitate',
  'applyPage.consent.conduct.title': 'Regulile de participare',
  'applyPage.consent.conduct': 'Citește regulile de participare',
  'applyPage.consent.newsletter': 'Vreau să primesc noutăți prin email',
  'applyPage.consent.renewed':
    'Acest text s-a schimbat de când ai răspuns sau este acum în altă limbă. Citește-l și răspunde din nou.',
  'applyPage.consent.unpublished':
    'Acest text nu este publicat încă, așa că acum nu ai cu ce fi de acord. Revino la acest pas după publicare: înscrierea ta nu poate fi trimisă înainte.',
  'applyPage.summary': 'Unele răspunsuri trebuie verificate. Încă nu s-a salvat nimic.',
  'applyPage.fault.tick': 'Bifează această căsuță; înscrierea nu poate fi trimisă fără ea.',
  'applyPage.fault.either': 'Scrie un număr de telefon, o adresă de email sau pe amândouă.',
  'applyPage.fault.medical':
    'Completează cel puțin unul dintre aceste trei câmpuri sau alege Nu la întrebarea de mai sus.',
  'applyPage.fault.children': 'Adaugă cel puțin un copil sau alege Nu la întrebarea de mai sus.',
  'applyPage.fault.phoneCountry': 'Alege țara acestui număr de telefon.',
  'applyPage.fault.birthDate':
    'Scrie o dată a nașterii începând cu anul 1900 și nu mai târziu de prima zi a misiunii.',
  'applyPage.fault.age':
    'Scrie o vârstă de la 0 la 17 ani. Cine are 18 ani sau mai mult se înscrie pe cont propriu.',
  'applyPage.notice.again':
    'Nu s-a salvat nimic, pentru că această pagină a stat deschisă prea mult. Ce ai scris a rămas aici: verifică și continuă.',
  'applyPage.notice.foreign':
    'Nu s-a salvat nimic, pentru că acest formular a fost deschis pentru altcineva sau nu a putut fi citit. Pasul apare așa cum este acum: completează-l și continuă.',
  'applyPage.notice.fast':
    'Ai trimis prea repede, așa că nu s-a salvat nimic. Așteaptă puțin, apoi continuă.',
  'applyPage.notice.unreadable':
    'Ce ai trimis nu a putut fi citit, așa că nu s-a salvat nimic. Completează din nou acest pas.',
  'applyPage.notice.limit':
    'Au fost prea multe încercări într-un timp scurt, așa că nu s-a salvat nimic. Ce ai scris a rămas aici: așteaptă o vreme, apoi continuă.',
  'applyPage.notice.stale':
    'Acest pas a fost salvat din altă pagină sau de pe alt dispozitiv după ce l-ai deschis. Apare așa cum este acum, iar ce ai scris aici nu s-a salvat.',
  'applyPage.notice.texts':
    'Textul unui acord s-a schimbat după ce ai deschis acest pas, așa că nu s-a salvat nimic. Citește-l și răspunde din nou.',
  'applyPage.notice.held':
    'Adresa de email a contului tău apare deja la noi pentru altă persoană, așa că nu s-a salvat nimic. Scrie-ne și rezolvăm.',
  'applyPage.notice.failed':
    'Răspunsurile tale nu au putut fi salvate acum. Au rămas aici: încearcă din nou peste câteva minute.',
  'applyPage.notice.changed':
    'Unele întrebări ale acestui sezon s-au schimbat de când ți-ai salvat ultima dată ciorna. Verifică-le înainte să trimiți înscrierea.',
  'applyPage.notice.closed':
    'Acest sezon nu mai primește înscrieri. Ciorna ta nu mai poate fi trimisă și se șterge la 90 de zile după închiderea înscrierilor.',
  'applyPage.typed': 'Ce ai scris',
  'applyPage.contact': 'Scrie-ne',
  'applyPage.honeypot': 'Lasă acest câmp gol',
  // The buttons: 18 characters at most in every language.
  'applyPage.button.next': 'Continuă',
  'applyPage.button.review': 'Vezi răspunsurile',
  'applyPage.button.back': 'Înapoi',
  'applyPage.button.leave': 'Salvează și ieși',
  'applyPage.button.save': 'Salvează',
  'applyPage.button.cancel': 'Lasă așa cum este',
  'applyPage.button.resume': 'Continuă',
  'applyPage.saved.title': 'Ciorna ta este salvată',
  'applyPage.saved.text': 'Poți închide această pagină și poți reveni de pe orice dispozitiv.',
  'applyPage.saved.until':
    'Poți închide această pagină și poți reveni de pe orice dispozitiv. Înscrierea poate fi trimisă până pe {date}.',
  'applyPage.early.title': 'Înscrierile nu s-au deschis încă',
  'applyPage.early.on': 'Înscrierile pentru {season} se deschid pe {date}.',
  'applyPage.early.text': 'Înscrierile pentru {season} nu s-au deschis încă.',
  'applyPage.closed.title': 'Înscrierile sunt închise',
  'applyPage.closed.text': '{season} nu mai primește înscrieri.',
  'applyPage.seasons': 'Vezi sezoanele',
  // docs/slices/P1-12.md, part 3: what was sent, and the refusals
  'applicationPage.title': 'Înscrierea ta',
  'applicationPage.own': 'Înscrierile tale',
  'applicationPage.own.empty': 'Încă nu te-ai înscris la niciun sezon.',
  'applicationPage.own.apply': 'Vezi sezoanele',
  'applicationPage.unverified.title': 'Confirmă mai întâi adresa ta de email',
  'applicationPage.unverified.text':
    'Ca să te înscrii, contul tău are nevoie de o adresă de email pe care ai confirmat-o. Deconectează-te, autentifică-te din nou și confirmă adresa când ți se cere.',
  'applicationPage.seasons.title': 'Alege un sezon',
  'applicationPage.seasons.intro': 'Aceste sezoane primesc înscrieri acum.',
  'applicationPage.seasons.apply': 'Înscrie-te',
  'applicationPage.seasons.applyTo': 'Înscrie-te: {season}',
  'applicationPage.none.title': 'Niciun sezon nu primește înscrieri acum',
  'applicationPage.none.next': 'Înscrierile pentru {season} se deschid pe {date}.',
  'applicationPage.none.unknown':
    'Încă nu există o dată pentru următorul sezon. Va fi anunțată pe site-ul public.',
  'applicationPage.site': 'Mergi la site',
  'applicationPage.review.intro':
    'Iată ce vei trimite ca să participi la {season}. Citește tot și schimbă ce trebuie schimbat.',
  'applicationPage.missing.title': 'Mai lipsește ceva',
  'applicationPage.missing.text':
    'Deschide fiecare dintre acești pași și completează-l înainte să trimiți înscrierea.',
  'applicationPage.answers': 'Răspunsurile tale',
  'applicationPage.edit': 'Editează',
  'applicationPage.editStep': 'Editează: {step}',
  'applicationPage.given': 'Completate pe {date}. Aceste date nu mai sunt afișate.',
  'applicationPage.given.part':
    'Completate pe {date}, dar lipsește ceva. Aceste date nu mai sunt afișate.',
  'applicationPage.pastor': 'Datele de contact ale pastorului tău',
  'applicationPage.guardian.contact': 'Datele de contact ale părintelui sau ale tutorelui tău',
  'applicationPage.child': 'Copilul {number}',
  'applicationPage.child.answer': '{name}, vârsta: {age}. Tricou: {size}.',
  'applicationPage.send.title': 'Trimite-ți înscrierea',
  'applicationPage.send.text':
    'După ce o trimiți, îți mai poți schimba răspunsurile până când echipa începe să le evalueze.',
  'applicationPage.send': 'Trimite înscrierea',
  'applicationPage.send.closed':
    'Acest sezon nu primește înscrieri acum, așa că această ciornă nu poate fi trimisă. O ciornă care nu este trimisă se șterge la 90 de zile după închiderea înscrierilor.',
  'applicationPage.sentOn': 'Trimisă pe {date}',
  'applicationPage.closesOn': 'O poți trimite până pe {date}.',
  'applicationPage.continue': 'Continuă',
  'applicationPage.next.draft': 'Răspunsurile tale sunt salvate, dar înscrierea nu a fost trimisă.',
  'applicationPage.next.submitted':
    'Echipa îți va citi înscrierea. Nu există o dată stabilită pentru decizie: îți vom scrie un email când este luată și o vei vedea și pe această pagină.',
  'applicationPage.next.in_review':
    'Echipa îți citește înscrierea, iar răspunsurile tale nu mai pot fi schimbate. Nu există o dată stabilită pentru decizie: îți vom scrie un email când este luată și o vei vedea și pe această pagină.',
  'applicationPage.next.accepted':
    'Ai un loc în acest sezon. Echipa îți va scrie despre ce urmează.',
  'applicationPage.next.waitlisted':
    'Deocamdată nu avem un loc liber pentru tine. Dacă se eliberează unul, echipa îți va scrie.',
  'applicationPage.next.declined':
    'De data aceasta echipa nu îți poate oferi un loc. Îți mulțumim că ai vrut să slujești.',
  'applicationPage.next.withdrawn':
    'Ți-ai retras înscrierea, iar echipa nu o va lua în considerare. Dacă nu ai dorit acest lucru sau te răzgândești, scrie echipei.',
  'applicationPage.done.sent':
    'Înscrierea ta a fost trimisă. Un email de confirmare este pe drum către tine.',
  'applicationPage.done.saved': 'Schimbările tale sunt salvate.',
  'applicationPage.done.savedDraft':
    'Ciorna ta este salvată. Poți reveni la ea de pe orice dispozitiv.',
  'applicationPage.done.withdrawn': 'Înscrierea ta a fost retrasă.',
  'applicationPage.done.asked': 'Un email nou este pe drum către părintele sau tutorele tău.',
  'applicationPage.done.noEmail':
    'Nu s-a trimis niciun email: printre datele părintelui sau ale tutorelui tău nu există nicio adresă de email. Echipa îi va cere acordul la telefon sau pe hârtie.',
  'applicationPage.guardian.title': 'Acordul părintelui sau al tutorelui tău',
  'applicationPage.guardian.why':
    'Vei avea sub 18 ani când începe sezonul, așa că înscrierea ta poate fi acceptată doar cu acest acord.',
  'applicationPage.guardian.notAsked':
    'Încă nu i-am cerut acordul părintelui sau tutorelui tău. Când îți trimiți înscrierea, îi cerem acordul: prin email, dacă ai scris adresa sa de email, altfel echipa i-l cere la telefon sau pe hârtie.',
  'applicationPage.guardian.details':
    'Datele de contact ale părintelui sau ale tutorelui tău lipsesc sau nu sunt complete, așa că nu îi putem cere acordul.',
  'applicationPage.guardian.noEmail':
    'Nu s-a trimis niciun email părintelui sau tutorelui tău. Dacă nu ai scris o adresă de email pentru el sau pentru ea, echipa îi va cere acordul la telefon sau pe hârtie.',
  'applicationPage.guardian.waiting':
    'Am cerut acordul pe {asked}. Emailul către părintele sau tutorele tău este pe drum, iar linkul din el poate fi folosit până pe {until}.',
  'applicationPage.guardian.asked':
    'Am cerut acordul prin email pe {asked}. Părintele sau tutorele tău poate răspunde prin linkul din acel email până pe {until}.',
  'applicationPage.guardian.undelivered':
    'Emailul din {asked} nu a putut fi livrat părintelui sau tutorelui tău. Poate că adresa pe care ai scris-o este greșită. Dacă nu are o adresă de email, echipa îi va cere acordul la telefon sau pe hârtie.',
  'applicationPage.guardian.unsent':
    'Emailul din {asked} către părintele sau tutorele tău nu a putut fi trimis.',
  'applicationPage.guardian.expired':
    'Am cerut acordul prin email pe {asked}, iar linkul a putut fi folosit până pe {until}. Nu a venit niciun răspuns.',
  'applicationPage.guardian.given': 'Părintele sau tutorele tău și-a dat acordul.',
  'applicationPage.guardian.declined': 'Părintele sau tutorele tău nu și-a dat acordul.',
  'applicationPage.guardian.ask': 'Cere din nou',
  'applicationPage.guardian.limit':
    'Deocamdată nu putem trimite alt email. Încearcă din nou mâine sau scrie echipei.',
  'applicationPage.guardian.limitAll':
    'Nu mai putem trimite alte emailuri pentru această înscriere. Scrie echipei, iar ea va cere acordul la telefon sau pe hârtie.',
  'applicationPage.guardian.fill': 'Completează datele',
  'applicationPage.guardian.change': 'Schimbă datele',
  'applicationPage.dates.title': 'Datele sezonului',
  'applicationPage.dates.close': 'Ultima zi de înscriere',
  'applicationPage.dates.training': 'Ziua de instruire',
  'applicationPage.dates.mission': 'Misiunea',
  'applicationPage.dates.evaluation': 'Ziua de evaluare',
  'applicationPage.dates.event': '{season}: {event}',
  'applicationPage.dates.calendar': 'Adaugă în calendar',
  'applicationPage.sent.title': 'Ce ai trimis',
  'applicationPage.sent.edit':
    'Îți poți schimba răspunsurile până când echipa începe să le evalueze.',
  'applicationPage.rules': 'Citește regulile de participare',
  'applicationPage.withdraw': 'Retrage înscrierea',
  'applicationPage.withdraw.title': 'Retrage-ți înscrierea',
  'applicationPage.withdraw.text':
    'Dacă nu mai poți participa, anunță echipa retrăgându-ți înscrierea.',
  'applicationPage.withdraw.question': 'Vrei să îți retragi înscrierea?',
  'applicationPage.withdraw.warning':
    'Nu vei putea anula retragerea și nici nu te vei putea înscrie din nou la acest sezon. Dacă te răzgândești, doar echipa poate îndrepta lucrurile.',
  'applicationPage.withdraw.confirm': 'Da, o retrag',
  'applicationPage.withdraw.keep': 'Nu, o păstrez',
  'applicationPage.refused.token':
    'Nu s-a schimbat nimic, pentru că această pagină a fost deschisă pentru altcineva sau nu a putut fi citită. Apare așa cum este acum: verific-o, apoi încearcă din nou.',
  'applicationPage.refused.fast':
    'Ai apăsat foarte repede, așa că nu s-a schimbat nimic. Verifică pagina, apoi apasă din nou butonul.',
  'applicationPage.refused.old':
    'Această pagină a stat deschisă mai mult de o zi, așa că nu s-a schimbat nimic. Verific-o, apoi încearcă din nou.',
  'applicationPage.refused.limit':
    'Au fost prea multe cereri, așa că nu s-a schimbat nimic. Încearcă din nou mai târziu.',
  'applicationPage.refused.asked':
    'Nu s-a trimis un email nou, pentru că s-a atins limita de emailuri către părintele sau tutorele tău.',
  'applicationPage.refused.incomplete': 'Înscrierea ta nu a fost trimisă, pentru că lipsește ceva.',
  'applicationPage.refused.formChanged':
    'Înscrierea ta nu a fost trimisă, pentru că întrebările acestui sezon s-au schimbat. Deschide acest pas, salvează-l ca să vezi întrebările noi, apoi revino și trimite înscrierea.',
  'applicationPage.refused.closed':
    'Înscrierea ta nu a fost trimisă: acest sezon nu o poate primi acum. O ciornă care nu este trimisă se șterge la 90 de zile după închiderea înscrierilor.',
  'applicationPage.refused.stale':
    'Înscrierea ta s-a schimbat după ce ai deschis această pagină, așa că nu s-a făcut nimic. Apare aici așa cum este acum. Verific-o, apoi încearcă din nou.',
  'applicationPage.refused.notEditable':
    'Acest lucru nu se mai poate face cu înscrierea ta așa cum este acum.',
  'applicationPage.refused.failed':
    'Ceva nu a mers bine. Verifică ce arată acum această pagină înainte să încerci din nou.',
  'applicationPage.refused.held':
    'Adresa de email a contului tău apare deja la noi pentru altă persoană, așa că nu s-a schimbat nimic. Scrie-ne și rezolvăm.',
  'refusedPage.home': 'Pagina principală',
  'refusedPage.account': 'Contul tău',
  'refusedPage.notFound.title': 'La această adresă nu există nimic',
  'refusedPage.notFound.text': 'Verifică adresa sau începe din nou de la pagina principală.',
  'refusedPage.forbidden.title': 'Nu poți deschide această pagină',
  'refusedPage.forbidden.text': 'Contul cu care te-ai autentificat nu are acces la ea.',
  'refusedPage.forbidden.account':
    'Te-ai autentificat ca @{handle}, iar acest cont nu are acces la ea.',
  'refusedPage.forbidden.other':
    'Dacă ai alt cont, deconectează-te și autentifică-te cu acela. Dacă ai nevoie de acces, cere-l echipei.',
  'refusedPage.secondFactor.title': 'Această pagină cere un al doilea pas de autentificare',
  'refusedPage.secondFactor.text':
    'Rolul tău o deschide doar când te autentifici cu un al doilea pas, cum ar fi un cod dintr-o aplicație.',
  'refusedPage.secondFactor.link': 'Configurează pasul',
  'refusedPage.recent.title': 'Autentifică-te din nou ca să continui',
  'refusedPage.recent.text':
    'Această pagină cere o autentificare recentă cu al doilea pas. După aceea vei reveni aici.',
  'refusedPage.recent.link': 'Autentifică-te iar',
  'refusedPage.provider.title': 'Autentificarea ta nu poate fi verificată acum',
  'refusedPage.provider.text':
    'Serviciul de autentificare nu răspunde. Încearcă din nou peste câteva minute.',
  // docs/slices/P1-12.md, part 3: the file of a question
  // Which files a question takes, under its label. The sizes are the limits of packages/media.
  'applyFile.kinds.image': 'O imagine (JPEG, PNG, WebP sau AVIF) de cel mult 25 MB.',
  'applyFile.kinds.pdf': 'Un PDF de cel mult 20 MB.',
  'applyFile.kinds.both':
    'O imagine (JPEG, PNG, WebP sau AVIF) de cel mult 25 MB sau un PDF de cel mult 20 MB.',
  'applyFile.saveFirst':
    'Fișierul se trimite separat. Apasă „{button}” ca să salvezi mai întâi celelalte răspunsuri, apoi revino la acest pas și adaugă fișierul. Altfel, pierzi ce ai scris de la ultima salvare.',
  // The buttons: 18 characters at most in every language.
  'applyFile.button.add': 'Adaugă fișierul',
  'applyFile.button.replace': 'Înlocuiește',
  'applyFile.button.remove': 'Elimină',
  // The link to a file whose name held nothing that could be kept.
  'applyFile.unnamed': 'Fișierul tău',
  'applyFile.unreadable': 'Această imagine nu a putut fi deschisă. Adaugă alta în locul ei.',
  'applyFile.unavailable': 'Fișierul tău nu poate fi afișat acum. Încearcă din nou mai târziu.',
  // What was done, and why nothing was.
  'applyFile.done.added': 'Fișierul a fost adăugat la înscrierea ta.',
  'applyFile.done.removed': 'Fișierul a fost eliminat.',
  'applyFile.refused.empty': 'Alege mai întâi un fișier.',
  'applyFile.refused.type':
    'Acest tip de fișier nu este acceptat aici. Alege unul dintre tipurile numite mai sus.',
  'applyFile.refused.size': 'Acest fișier este prea mare. Alege unul mai mic.',
  'applyFile.refused.required':
    'Această întrebare are nevoie de un fișier, iar înscrierea ta este deja trimisă. Poți înlocui fișierul.',
  'applyFile.refused.stale':
    'Înscrierea ta s-a schimbat după ce ai deschis această pagină, așa că fișierul a rămas cum era. Verifică înscrierea așa cum este acum, apoi încearcă din nou.',
  'applyFile.refused.token':
    'Nu s-a schimbat nimic, pentru că formularul a fost deschis pentru altcineva sau nu a putut fi citit. Încearcă din nou.',
  'applyFile.refused.fast': 'Ai trimis prea repede. Încearcă din nou.',
  'applyFile.refused.old': 'Această pagină a stat deschisă prea mult. Încearcă din nou.',
  'applyFile.refused.held':
    'Adresa de email a contului tău apare deja la noi pentru altă persoană, așa că nu s-a schimbat nimic. Scrie-ne și rezolvăm.',
  // The page of a post that could not be taken back to the form.
  'applyFile.page.size.title': 'Acest fișier este prea mare',
  'applyFile.page.size.text':
    'O imagine poate avea cel mult 25 MB, iar un PDF cel mult 20 MB. Mergi înapoi și alege un fișier mai mic.',
  'applyFile.page.form.title': 'Fișierul nu a putut fi citit',
  'applyFile.page.form.text': 'Mergi înapoi la formular și alege din nou fișierul.',
  'applyFile.page.limit.title': 'Prea multe fișiere într-un timp scurt',
  'applyFile.page.limit.text': 'Așteaptă câteva minute, apoi mergi înapoi și încearcă din nou.',
  'applyFile.page.unavailable.title': 'Fișierele nu sunt disponibile acum',
  'applyFile.page.unavailable.text': 'Problema este la noi. Încearcă din nou peste câteva minute.',
  'applyFile.page.back': 'Înapoi la formular',
};
