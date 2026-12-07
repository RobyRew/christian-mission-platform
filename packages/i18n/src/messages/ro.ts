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
  'home.prepare.calendar': 'Zilele de instruire, plecările și toate datele importante.',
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
    'Țara numărului tău de telefon, care îi dă prefixul internațional.',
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
    'Țara numărului de telefon al pastorului, care îi dă prefixul internațional. Este păstrată criptat.',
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
    'Misiunea lucrează cu copii, așa că echipa trebuie să știe ce ai mai făcut până acum.',
  'apply.field.earlierTrips.label': 'Misiuni la care ai participat',
  'apply.field.earlierTrips.purpose':
    'Ajută echipa să te pună acolo unde experiența ta este cel mai folositoare.',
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
    'Ca echipa să aibă grijă de tine în timpul misiunii. Aceste răspunsuri sunt păstrate criptat.',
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
    'Țara numărului de telefon al persoanei de contact, care îi dă prefixul internațional.',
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
    'Țara numărului de telefon al părintelui sau al tutorelui, care îi dă prefixul internațional. Este păstrată criptat.',
  'apply.field.guardian.phone.label': 'Telefonul părintelui sau al tutorelui',
  'apply.field.guardian.phone.purpose':
    'Echipa îi poate înregistra acordul și prin telefon. Scrie un număr de telefon, o adresă de email sau pe amândouă. Sunt păstrate criptat.',
  'apply.field.guardian.email.label': 'Adresa de email a părintelui sau a tutorelui',
  'apply.field.guardian.email.purpose':
    'Îi trimitem la această adresă un link prin care își poate da acordul. Adresa este păstrată criptat.',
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
    'Vârsta în prima zi a misiunii, ca echipa să poată planifica de ce are nevoie.',
  'apply.field.dependent.tshirtSize.label': 'Mărimea tricoului copilului',
  'apply.field.dependent.tshirtSize.purpose':
    'Fiecare copil care călătorește cu tine este inclus și în comanda de tricouri.',
  'apply.field.consents.privacy.label': 'Am citit nota de informare privind datele personale',
  'apply.field.consents.privacy.purpose':
    'Spune ce se face cu datele tale; înscrierea poate fi trimisă doar după ce ai citit-o.',
  'apply.field.consents.conduct.label': 'Am citit codul de conduită și îl voi respecta',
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
  'apply.status.in_review': 'În analiză',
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
};
