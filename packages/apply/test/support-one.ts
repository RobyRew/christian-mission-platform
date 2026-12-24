/** What the tests of the one page share (docs/slices/P1-19.md): a whole post, invented. */

/** The fields of an adult who answers no more than is asked, as the page posts them. */
export const SHORT: Readonly<Record<string, unknown>> = {
  givenName: 'Ana',
  familyName: 'Example',
  phoneCountry: 'RO',
  phone: '0722 123 456',
  'birthDate.day': '5',
  'birthDate.month': '3',
  'birthDate.year': '1996',
  country: 'RO',
  city: 'Satul Exemplu',
  languages: 'ro',
  church: 'Example Church',
  'pastor.name': 'Andrei Example',
  'pastor.reach': '0744 555 013',
  helpDuring: ['games', 'songs'],
  tshirtSize: 'm',
  tshirtFit: 'fitted',
  'emergency.name': 'Maria Example',
  'emergency.relationship': 'parent',
  'emergency.phone': '0733 555 012',
  'medical.hasNeeds': 'no',
  hasDependents: 'no',
  'consents.privacy': 'on',
  'consents.conduct': 'on',
  'consents.photo': 'yes',
};
