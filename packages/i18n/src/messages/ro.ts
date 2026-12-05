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
  'nav.rules': 'Reguli și pregătire',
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
    'Împreună am slujit mulți copii. Mulțumim fiecărui voluntar, fiecărei familii și fiecărui donator.',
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
  'home.countdown.startsLocal': 'Începe pe {date}, la ora {time}, ora ta',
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
  'resources.public.kind.song': 'Cântări',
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
  'contact.description': 'Scrie-i echipei misiunii sau propune un loc pentru o misiune viitoare.',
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
    'Folosim numele și adresa ta de email, iar într-o propunere și numărul tău de telefon și locul propus, doar ca să îți răspundem și să analizăm ce ne-ai trimis.',
  'contact.privacy.link': 'Cum prelucrăm datele personale',
  'contact.honeypot': 'Lasă acest câmp gol',
  'contact.thanks.heading': 'Mulțumim că ne-ai scris',
  'contact.thanks.text':
    'Mesajul tău a ajuns la echipă. Răspunsul va veni prin email, în limba română.',
  'contact.thanks.again': 'Scrie alt mesaj',
  'contact.location.heading': 'Știi un loc pentru o misiune?',
  'contact.location.text':
    'Spune-ne despre o școală, o biserică sau o curte unde s-ar putea ține o misiune viitoare.',
  'contact.location.action': 'Propune o locație',
  'proposal.heading': 'Propune o locație',
  'proposal.intro':
    'Spune-ne despre un loc unde s-ar putea ține o misiune viitoare. Echipa citește fiecare propunere și răspunde prin email.',
  'proposal.description':
    'Propune o școală, o biserică sau o curte ca loc pentru o misiune viitoare.',
  'proposal.required': 'Toate câmpurile sunt obligatorii, în afară de cele marcate ca opționale.',
  'proposal.group.you': 'Despre tine',
  'proposal.group.place': 'Unde se află',
  'proposal.group.site': 'Locul',
  'proposal.group.why': 'De ce acolo',
  'proposal.label.phone': 'Numărul tău de telefon',
  'proposal.label.country': 'Țara',
  'proposal.label.region': 'Regiunea sau județul',
  'proposal.label.place': 'Orașul sau satul',
  'proposal.label.site': 'Tipul locului',
  'proposal.label.siteDetail': 'Descrie locul',
  'proposal.label.aim': 'Ce ar putea face misiunea acolo',
  'proposal.label.reason': 'De ce acest loc',
  'proposal.hint.phone': 'Doar dacă vrei să te și sunăm.',
  'proposal.hint.siteDetail': 'Obligatoriu când alegi Altul.',
  'proposal.choose.country': 'Alege țara',
  'proposal.site.school': 'Școală',
  'proposal.site.church': 'Biserică',
  'proposal.site.yard': 'Curte sau teren deschis',
  'proposal.site.other': 'Altul',
  'proposal.error.phone': 'Folosește doar cifre, spații și semnele + ( ) - .',
  'proposal.error.siteDetail': 'Descrie locul când alegi Altul.',
  'proposal.send': 'Trimite propunerea',
  'proposal.thanks.heading': 'Mulțumim pentru propunere',
  'proposal.thanks.text':
    'Propunerea ta a ajuns la echipă. Răspunsul va veni prin email, în limba română.',
  'proposal.thanks.again': 'Propune altă locație',
};
