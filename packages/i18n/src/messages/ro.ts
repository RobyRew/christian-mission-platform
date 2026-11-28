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
};
