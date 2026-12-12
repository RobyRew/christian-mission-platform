import type { MessageKey } from './en.ts';

/** The words of the interfaces in Spanish. */
export const es: Record<MessageKey, string> = {
  'shell.skip': 'Saltar al contenido',
  'shell.menu': 'Menú',
  'shell.close': 'Cerrar',
  'shell.main': 'Menú principal',
  'shell.home': '{organisation}, página principal',
  'shell.language': 'Idioma',
  'shell.apply': 'Inscríbete',
  'shell.donate': 'Dona',

  'nav.mission': 'La misión',
  'nav.about': 'Quiénes somos',
  'nav.resources': 'Recursos',
  'nav.rules': 'Normas y equipaje',
  'nav.getInvolved': 'Participa',
  'nav.contact': 'Contacto',
  'nav.privacy': 'Privacidad',
  'nav.terms': 'Condiciones',
  'nav.calendar': 'Calendario',

  'footer.label': 'Pie de página',
  'footer.site': 'Explorar',
  'footer.legal': 'Información legal',

  'error.notFound.title': 'Página no encontrada',
  'error.notFound.text':
    'No hay ninguna página en esta dirección. Puede que se haya movido o que el enlace sea incorrecto.',
  'error.server.title': 'Algo ha fallado',
  'error.server.text':
    'No se ha podido mostrar la página. Inténtalo de nuevo dentro de un momento.',
  'error.home': 'Página principal',

  'home.state.announced.headline': 'La próxima misión está en camino',
  'home.state.announced.sentence':
    'Las fechas ya están fijadas. Lee de qué trata la misión y prepárate para unirte al equipo.',
  'home.state.registration_open.headline': 'Las inscripciones están abiertas',
  'home.state.registration_open.sentence':
    'Sirve a los niños en una misión con un equipo unido. Inscríbete ahora y te guiaremos en cada paso.',
  'home.state.preparation.headline': 'El equipo se está preparando',
  'home.state.preparation.sentence':
    'Formación, normas y recursos para quienes participan. Inicia sesión para ver lo que necesitas antes de partir.',
  'home.state.in_mission.headline': 'Ya estamos allí',
  'home.state.in_mission.sentence':
    'El equipo está ahora mismo con los niños. Tus donativos y tus oraciones sostienen esta obra.',
  'home.state.thanks.headline': 'Gracias por esta temporada',
  'home.state.thanks.sentence':
    'Juntos servimos a muchos niños. Gracias a cada voluntario, familia y donante que lo hizo posible.',
  'home.evergreen.headline': '{organisation}',
  'home.action.notify': 'Avísame',
  'home.action.signIn': 'Iniciar sesión',
  'home.countdown.days.one': 'día',
  'home.countdown.days.few': 'días',
  'home.countdown.days.other': 'días',
  'home.countdown.sentence.one': 'Falta {count} día para la misión',
  'home.countdown.sentence.few': 'Faltan {count} días para la misión',
  'home.countdown.sentence.other': 'Faltan {count} días para la misión',
  'home.countdown.hours': 'horas',
  'home.countdown.minutes': 'minutos',
  'home.countdown.seconds': 'segundos',
  'home.countdown.startsZone': 'Empieza el {date} a las {time} ({zone})',
  'home.countdown.startsLocal': 'Empieza el {date} a las {time}, en tu hora local',
  'home.countdown.now': 'Ya estamos allí',
  'home.countdown.pause': 'Pausar',
  'home.countdown.play': 'Reanudar',
  'home.facts.when': 'Cuándo',
  'home.facts.registrationOpens': 'Abren las inscripciones',
  'home.facts.applyBy': 'Inscripción hasta',
  'home.facts.contribution': 'Aportación',
  'home.facts.otherRegions': 'Otras regiones',
  'home.prepare.heading': 'Prepárate',
  'home.prepare.resources': 'Guías, canciones y materiales para los días de campamento.',
  'home.prepare.rules': 'Lo que pedimos a cada voluntario y cómo prepararte.',
  'home.prepare.calendar':
    'Todas las fechas clave de la temporada, desde la inscripción hasta la misión.',
  'home.story.label': 'Nuestra historia',
  'home.finalCall.line': '¿Quieres formar parte del equipo?',

  'forms.required': 'obligatorio',
  'forms.optional': 'opcional',
  'forms.yes': 'Sí',
  'forms.no': 'No',
  'forms.rating': '{value} de {scale}',
  'forms.notAnswered': 'Sin respuesta',
  'forms.fileAttached': 'Archivo adjunto',
  'forms.error.required': 'Responde a esta pregunta.',
  'forms.error.too_long': 'Usa menos caracteres: {max} como máximo.',
  'forms.error.control_character':
    'Quita los tabuladores y otros caracteres especiales o invisibles.',
  'forms.error.markup': 'Pon un espacio después de cada signo < o quítalo.',
  'forms.error.not_a_number': 'Escribe un número solo con cifras, por ejemplo 12 o 2,5.',
  'forms.error.not_integer': 'Escribe un número entero, sin decimales.',
  'forms.error.out_of_range': 'Usa un valor dentro del intervalo permitido.',
  'forms.error.out_of_range.between': 'Usa un valor de {min} a {max}.',
  'forms.error.out_of_range.atLeast': 'Usa un valor igual o mayor que {min}.',
  'forms.error.out_of_range.atMost': 'Usa un valor igual o menor que {max}.',
  'forms.error.not_a_date': 'Escribe una fecha que exista, por ejemplo 2027-07-15.',
  'forms.error.unknown_option': 'Elige una de las opciones que se muestran.',
  'forms.error.too_few': 'Elige al menos {min} de las opciones.',
  'forms.error.too_many': 'Elige como máximo {max} de las opciones.',
  'forms.error.not_a_file': 'Vuelve a adjuntar el archivo.',
  'forms.error.unknown_question':
    'El formulario ha cambiado. Recarga la página e inténtalo de nuevo.',
  'forms.error.wrong_type': 'No se ha podido leer la respuesta. Responde de nuevo a la pregunta.',

  'email.footer.automatic': 'Este mensaje lo ha enviado {organisation}.',

  'email.application.received.subject': 'Novedades sobre tu solicitud para {season}',
  'email.application.received.preheader':
    'Abre este mensaje para leer las novedades sobre tu solicitud.',
  'email.application.received.heading': 'Tu solicitud ha llegado',
  'email.application.received.p1':
    'Hola, {givenName}: gracias por presentar tu solicitud para {season} con {organisation}.',
  'email.application.received.p2':
    'Hemos recibido tu solicitud. El equipo la leerá y te volverá a escribir cuando haya novedades.',
  'email.application.received.action': 'Ver solicitud',
  'email.application.in_review.subject': 'Novedades sobre tu solicitud para {season}',
  'email.application.in_review.preheader':
    'Abre este mensaje para leer las novedades sobre tu solicitud.',
  'email.application.in_review.heading': 'Estamos revisando tu solicitud',
  'email.application.in_review.p1':
    'Hola, {givenName}: el equipo de {organisation} ha empezado a revisar tu solicitud para {season}.',
  'email.application.in_review.p2':
    'Por ahora no tienes que hacer nada. Te volveremos a escribir cuando se haya tomado una decisión.',
  'email.application.in_review.action': 'Ver solicitud',
  'email.application.accepted.subject': 'Novedades sobre tu solicitud para {season}',
  'email.application.accepted.preheader':
    'Abre este mensaje para leer las novedades sobre tu solicitud.',
  'email.application.accepted.heading': 'Tu solicitud ha sido aceptada',
  'email.application.accepted.p1':
    'Hola, {givenName}: nos alegra comunicarte que tu solicitud para {season} ha sido aceptada.',
  'email.application.accepted.p2':
    '{organisation} te enviará los próximos pasos y lo que debes preparar antes de que empiece la temporada.',
  'email.application.accepted.action': 'Ver solicitud',
  'email.application.waitlisted.subject': 'Novedades sobre tu solicitud para {season}',
  'email.application.waitlisted.preheader':
    'Abre este mensaje para leer las novedades sobre tu solicitud.',
  'email.application.waitlisted.heading': 'Estás en la lista de espera',
  'email.application.waitlisted.p1':
    'Hola, {givenName}: gracias por tu solicitud para {season}. Por ahora todas las plazas están ocupadas, así que tu solicitud está en la lista de espera.',
  'email.application.waitlisted.p2':
    'Si queda una plaza libre, {organisation} te escribirá. No tienes que volver a presentar la solicitud.',
  'email.application.waitlisted.action': 'Ver solicitud',
  'email.application.declined.subject': 'Novedades sobre tu solicitud para {season}',
  'email.application.declined.preheader':
    'Abre este mensaje para leer las novedades sobre tu solicitud.',
  'email.application.declined.heading': 'Sobre tu solicitud',
  'email.application.declined.p1':
    'Hola, {givenName}: gracias por presentar tu solicitud para {season}. Después de pensarlo con atención, esta vez no podemos ofrecerte una plaza.',
  'email.application.declined.p2':
    'Agradecemos tu interés en {organisation} y esperamos volver a saber de ti.',
  'email.application.declined.action': 'Ver solicitud',
  'email.application.withdrawn.subject': 'Novedades sobre tu solicitud para {season}',
  'email.application.withdrawn.preheader':
    'Abre este mensaje para leer las novedades sobre tu solicitud.',
  'email.application.withdrawn.heading': 'Tu solicitud ha sido retirada',
  'email.application.withdrawn.p1':
    'Hola, {givenName}: tu solicitud para {season} ha sido retirada.',
  'email.application.withdrawn.p2':
    'Si no era lo que querías, o cambias de opinión, ponte en contacto con {organisation}.',
  'email.application.withdrawn.action': 'Ver solicitud',
  'email.guardian.consent_request.subject': 'Una petición de consentimiento para una solicitud',
  'email.guardian.consent_request.preheader':
    'Una solicitud para {season} necesita el consentimiento de una madre, un padre o un tutor.',
  'email.guardian.consent_request.heading': 'Consentimiento para una solicitud',
  'email.guardian.consent_request.p1':
    'Hola, {guardianName}: {applicantName} ha presentado una solicitud para {season} con {organisation} y te ha indicado como madre, padre o tutor.',
  'email.guardian.consent_request.p2':
    'La solicitud solo puede seguir adelante con tu consentimiento. Léela y después da o niega tu consentimiento.',
  'email.guardian.consent_request.p3':
    'Si no sabes nada de esta solicitud, puedes ignorar este mensaje: no ocurrirá nada sin tu consentimiento.',
  'email.guardian.consent_request.action': 'Ver la petición',
  'email.contact.reply.subject': 'Una respuesta a tu mensaje',
  'email.contact.reply.preheader': 'Hemos respondido al mensaje que nos enviaste.',
  'email.contact.reply.heading': 'Gracias por escribirnos',
  'email.contact.reply.p1': 'Gracias por escribir a {organisation}. Esta es nuestra respuesta.',
  'email.role.waiting.subject': 'Un rol espera tu segundo paso de inicio de sesión',
  'email.role.waiting.preheader':
    'Añade un segundo paso de inicio de sesión para empezar a usarlo.',
  'email.role.waiting.heading': 'Tu nuevo rol te espera',
  'email.role.waiting.p1': 'Hola, {givenName}: se te ha asignado el rol {role} para {scope}.',
  'email.role.waiting.p2':
    'El rol se activa cuando tu cuenta tenga un segundo paso de inicio de sesión, como una llave de acceso o una aplicación de autenticación. Hasta entonces no da ningún acceso.',
  'email.role.waiting.action': 'Configurar el inicio de sesión',
  'email.role.active.subject': 'Tu rol ya está activo',
  'email.role.active.preheader': 'Puedes empezar a usarlo hoy.',
  'email.role.active.heading': 'Tu rol está activo',
  'email.role.active.p1': 'Hola, {givenName}: tu rol {role} para {scope} ya está activo.',
  'email.role.active.p2': 'Podrás usarlo la próxima vez que inicies sesión.',
  'email.role.active.action': 'Iniciar sesión',
  'email.role.activated.subject': 'Un rol que asignaste ya está activo',
  'email.role.activated.preheader': 'La persona ha añadido un segundo paso de inicio de sesión.',
  'email.role.activated.heading': 'Un rol que asignaste está activo',
  'email.role.activated.p1':
    'Hola, {givenName}: {personName} ha añadido un segundo paso de inicio de sesión, así que el rol {role} para {scope} que asignaste ya está activo.',
  'email.notice.application_digest.subject': 'Resumen diario de solicitudes nuevas',
  'email.notice.application_digest.preheader': 'Hay solicitudes nuevas pendientes de revisión.',
  'email.notice.application_digest.heading': 'Solicitudes nuevas',
  'email.notice.application_digest.p1':
    'Estas temporadas han recibido solicitudes desde el último resumen.',
  'email.notice.application_digest.action': 'Ver solicitudes',
  'email.notice.contact_alert.subject': 'Mensajes nuevos en la bandeja de entrada',
  'email.notice.contact_alert.preheader': 'Tienes mensajes pendientes dirigidos a ti.',
  'email.notice.contact_alert.heading': 'Mensajes nuevos para ti',
  'email.notice.contact_alert.p1':
    'Tienes en la bandeja de entrada mensajes nuevos enviados desde el formulario de contacto y dirigidos a ti. Ábrela para leerlos.',
  'email.notice.contact_alert.action': 'Abrir la bandeja',
  'email.notice.digest.season':
    '{season} — solicitudes nuevas: {submitted}; pendientes de revisión: {waiting}.',
  'email.notice.digest.more': 'Otras temporadas con solicitudes nuevas: {count}.',
  'email.notice.alert.count': 'Mensajes pendientes: {count}.',
  'email.notice.footerLink': 'Cambiar estos correos',

  // P1-07: the tone of a `rule_cards` card, said to a screen reader beside its title (decision 9).
  'blocks.ruleCards.do': 'Qué hacer',
  'blocks.ruleCards.dont': 'Qué evitar',
  'blocks.ruleCards.bring': 'Qué llevar',
  'blocks.ruleCards.note': 'Conviene saber',

  // The six content pages (docs/slices/P1-07.md, part 1).
  'pages.empty.text': 'Estamos escribiendo esta página. Vuelve pronto, por favor.',
  'pages.about.description': 'Quiénes somos, qué hacemos y las personas que lo hacen.',
  'pages.mission.description': 'La próxima misión: sus fechas, la aportación y cómo participar.',
  'pages.rules.description': 'Cómo servimos juntos, qué ponerse y qué llevar.',
  'pages.getInvolved.description': 'Formas de participar, de donar y de prepararse.',
  'pages.privacy.description': 'Qué hacen este sitio y sus aplicaciones con los datos personales.',
  'pages.terms.description': 'Las condiciones de uso de este sitio y de sus aplicaciones.',
  // The key dates (docs/slices/P1-S2.md).
  'pages.calendar.description':
    'Las fechas clave de cada temporada, desde la inscripción hasta el día de evaluación.',
  'calendar.none': 'Todavía no hay fechas que mostrar.',
  'calendar.past': 'Ya pasó',
  'calendar.startTime': 'a las {time} ({zone})',
  'mission.none': 'La próxima misión aún no se ha anunciado.',
  'mission.dates': 'Fechas',
  'mission.date.registrationOpens': 'Se abren las inscripciones',
  'mission.date.registrationCloses': 'Se cierran las inscripciones',
  'mission.date.trainingDay': 'Día de formación',
  'mission.date.start': 'Comienza la misión',
  'mission.date.end': 'Termina la misión',
  'mission.date.evaluationDay': 'Día de evaluación',
  'mission.training.venue': 'Lugar',
  'mission.training.address': 'Dirección',
  'mission.training.hour': 'Hora',
  'mission.costs': 'Aportación por región',
  'getInvolved.packing': 'Lista de equipaje',
  'getInvolved.letter.title': 'Carta de apoyo',
  'getInvolved.letter.text':
    'Una carta para entregar a tu iglesia, a tu familia y a tus amigos cuando les pidas que apoyen tu misión.',
  'getInvolved.letter.download': 'Descargar ({language})',

  // The public resources (docs/slices/P1-08.md, part 1).
  'resources.public.heading': 'Recursos',
  'resources.public.seasons': 'Temporadas',
  'resources.public.allSeasons': 'Todas',
  'resources.public.pastSeasons': 'Temporadas anteriores',
  'resources.public.kinds': 'Tipo',
  'resources.public.allKinds': 'Todos los tipos',
  'resources.public.kind.lesson': 'Lecciones',
  'resources.public.kind.song': 'Canciones',
  'resources.public.kind.planning': 'Planificación',
  'resources.public.kind.game': 'Juegos',
  'resources.public.kind.support_letter': 'Cartas',
  'resources.public.pastSeason': 'temporada anterior',
  'resources.public.language.en': 'inglés',
  'resources.public.language.ro': 'rumano',
  'resources.public.language.es': 'español',
  'resources.public.pdf': 'PDF en {language}, {size}',
  'resources.public.link': 'Enlace en {language}',
  'resources.public.emptySeason': 'Todavía no se ha publicado nada para esta temporada.',
  'resources.public.emptyAll':
    'Todavía no se ha publicado ningún recurso. Vuelve pronto, por favor.',
  'resources.public.toAllSeasons': 'Ver todas',

  // Contact and location proposals (docs/slices/P1-09.md, part 1).
  'contact.description': 'Escribe al equipo de la misión o propón un lugar para una misión futura.',
  'contact.intro':
    'Escríbenos tu pregunta y la persona adecuada te responderá por correo electrónico.',
  'contact.form.heading': 'Escríbenos',
  'contact.form.required': 'Todos los campos son obligatorios.',
  'contact.label.name': 'Tu nombre',
  'contact.label.email': 'Tu correo electrónico',
  'contact.label.route': 'Quién debe leerlo',
  'contact.label.body': 'Tu mensaje',
  'contact.hint.email': 'Solo lo usamos para responderte.',
  'contact.hint.length': 'Al menos {min} caracteres.',
  'contact.route.general': 'El equipo de la misión',
  'contact.route.location': 'Propuestas de lugares',
  'contact.send': 'Enviar mensaje',
  'contact.noscript':
    'Este formulario necesita JavaScript, que comprueba que lo envía una persona. Activa JavaScript para enviar el formulario.',
  'contact.unavailable':
    'El formulario no está disponible en este momento. Vuelve a intentarlo más tarde, por favor.',
  'contact.limit':
    'Se han enviado varios formularios desde tu conexión en poco tiempo. Espera un rato y vuelve a enviar el formulario, por favor.',
  'contact.resend': 'Vuelve a enviar el formulario, por favor. Lo que has escrito sigue aquí.',
  'contact.unreadable':
    'No hemos podido leer el formulario tal como se envió. Rellénalo y vuelve a enviarlo, por favor.',
  'contact.botCheck':
    'No hemos podido confirmar que el formulario lo haya enviado una persona. Vuelve a enviarlo, por favor.',
  'contact.failed':
    'El formulario no se ha podido enviar ahora. Lo que has escrito sigue aquí; vuelve a intentarlo dentro de unos minutos, por favor.',
  'contact.summary': 'Algunos campos necesitan tu atención',
  'contact.error.blank': 'Rellena este campo.',
  'contact.error.too_short': 'Escribe al menos {min} caracteres.',
  'contact.error.too_long': 'Usa menos caracteres: {max} como máximo.',
  'contact.error.markup': 'Pon un espacio después de cada signo < o quítalo.',
  'contact.error.control_character':
    'Quita los tabuladores y otros caracteres especiales o invisibles.',
  'contact.error.address': 'Escribe la dirección de correo completa, sin espacios.',
  'contact.error.choice': 'Elige una de las opciones que se muestran.',
  // Marked for the legal review (docs/slices/P1-09.md, Open 8): the sentence under the two forms about how
  // what is sent is used, written by the build until the owner gives it with a link to the privacy notice.
  'contact.privacy':
    'Usamos tu nombre y tu correo electrónico, y en una propuesta también tu teléfono y el lugar que propones, solo para responderte y estudiar lo que nos has enviado.',
  'contact.privacy.link': 'Cómo tratamos los datos personales',
  'contact.honeypot': 'Deja este campo vacío',
  'contact.thanks.heading': 'Gracias por escribirnos',
  'contact.thanks.text':
    'Tu mensaje ha llegado al equipo. La respuesta llegará por correo electrónico, en español.',
  'contact.thanks.again': 'Escribe otro',
  'contact.location.heading': '¿Conoces un lugar para una misión?',
  'contact.location.text':
    'Háblanos de una escuela, una iglesia o un patio donde podría celebrarse una misión futura.',
  'contact.location.action': 'Proponer un lugar',
  'proposal.heading': 'Proponer un lugar',
  'proposal.intro':
    'Háblanos de un lugar donde podría celebrarse una misión futura. El equipo lee cada propuesta y responde por correo electrónico.',
  'proposal.description':
    'Propón una escuela, una iglesia o un patio como lugar de una misión futura.',
  'proposal.required': 'Todos los campos son obligatorios, salvo los marcados como opcionales.',
  'proposal.group.you': 'Sobre ti',
  'proposal.group.place': 'Dónde está',
  'proposal.group.site': 'El lugar',
  'proposal.group.why': 'Por qué allí',
  'proposal.label.phone': 'Tu número de teléfono',
  'proposal.label.country': 'País',
  'proposal.label.region': 'Región o provincia',
  'proposal.label.place': 'Ciudad o pueblo',
  'proposal.label.site': 'Tipo de lugar',
  'proposal.label.siteDetail': 'Describe el lugar',
  'proposal.label.aim': 'Qué podría hacer allí la misión',
  'proposal.label.reason': 'Por qué este lugar',
  'proposal.hint.phone': 'Solo si también quieres que te llamemos.',
  'proposal.hint.siteDetail': 'Obligatorio si eliges Otro.',
  'proposal.choose.country': 'Elige un país',
  'proposal.site.school': 'Escuela',
  'proposal.site.church': 'Iglesia',
  'proposal.site.yard': 'Patio o terreno abierto',
  'proposal.site.other': 'Otro',
  'proposal.error.phone': 'Usa solo cifras, espacios y los signos + ( ) - .',
  'proposal.error.siteDetail': 'Describe el lugar si eliges Otro.',
  'proposal.send': 'Enviar propuesta',
  'proposal.thanks.heading': 'Gracias por tu propuesta',
  'proposal.thanks.text':
    'Tu propuesta ha llegado al equipo. La respuesta llegará por correo electrónico, en español.',
  'proposal.thanks.again': 'Propón otro lugar',

  // The application (docs/slices/P1-12.md, part 1): the steps, the fields' labels and purposes, the options,
  // the messages of `FieldError`, the status words and the sentences of the two groups given.
  'apply.step.about': 'Sobre ti',
  'apply.step.contact': 'Datos de contacto',
  'apply.step.church': 'Iglesia',
  'apply.step.help': 'Cómo puedes ayudar',
  'apply.step.health': 'Salud y emergencias',
  'apply.step.guardian': 'Padre, madre o tutor',
  'apply.step.dependents': 'Niños que viajan contigo',
  'apply.step.season': 'Preguntas de esta temporada',
  'apply.step.consents': 'Consentimientos',
  'apply.step.review': 'Revisar y enviar',
  'apply.field.email.label': 'Correo electrónico',
  'apply.field.email.purpose':
    'Te escribimos sobre tu solicitud a esta dirección, la misma con la que has iniciado sesión.',
  'apply.field.givenName.label': 'Nombre',
  'apply.field.givenName.purpose': 'Para que el equipo sepa quién eres y cómo llamarte.',
  'apply.field.familyName.label': 'Apellidos',
  'apply.field.familyName.purpose':
    'Junto con tu nombre, te distingue de otras personas que se inscriben.',
  'apply.field.birthDate.label': 'Fecha de nacimiento',
  'apply.field.birthDate.purpose':
    'Tu edad el primer día de la misión indica si un padre, una madre o un tutor debe dar su consentimiento.',
  'apply.field.languages.label': 'Idiomas que hablas',
  'apply.field.languages.purpose':
    'Los equipos se forman para que cada uno pueda hablar con los niños y entre sí.',
  'apply.field.otherLanguage.label': 'Otro idioma',
  'apply.field.otherLanguage.purpose': 'Escribe el idioma que hablas y que no está en la lista.',
  'apply.field.tshirtSize.label': 'Talla de camiseta',
  'apply.field.tshirtSize.purpose': 'El equipo encarga las camisetas de la misión por tallas.',
  'apply.field.tshirtFit.label': 'Corte de camiseta',
  'apply.field.tshirtFit.purpose': 'Las camisetas tienen dos cortes; elige el que prefieras.',
  'apply.field.phoneCountry.label': 'Prefijo del país',
  'apply.field.phoneCountry.purpose':
    'El país de tu número de teléfono, que da su prefijo internacional. Elígelo antes de escribir el número.',
  'apply.field.phone.label': 'Número de teléfono',
  'apply.field.phone.purpose':
    'Para que el equipo pueda localizarte rápido antes de la misión y durante ella.',
  'apply.field.country.label': 'País de residencia',
  'apply.field.country.purpose':
    'Fija tu región, de la que dependen tu aportación y tu coordinador regional.',
  'apply.field.city.label': 'Localidad',
  'apply.field.city.purpose': 'Ayuda al equipo a planificar el viaje a la misión.',
  'apply.field.postalAddress.label': 'Dirección postal',
  'apply.field.postalAddress.purpose':
    'Opcional, para lo que el equipo tenga que enviarte por correo postal.',
  'apply.field.church.label': 'Tu iglesia',
  'apply.field.church.purpose': 'Al equipo le gusta saber a qué iglesia perteneces.',
  'apply.field.pastor.name.label': 'Nombre de tu pastor',
  'apply.field.pastor.name.purpose':
    'El equipo lo guarda para saber quién dirige tu iglesia; no se usa para contactar con tu pastor. Se guarda cifrado.',
  'apply.field.pastor.phoneCountry.label': 'Prefijo del país del teléfono de tu pastor',
  'apply.field.pastor.phoneCountry.purpose':
    'El país del número de teléfono de tu pastor, que da su prefijo internacional. Elígelo antes de escribir el número. Se guarda cifrado.',
  'apply.field.pastor.phone.label': 'Número de teléfono de tu pastor',
  'apply.field.pastor.phone.purpose':
    'Indica un número de teléfono, un correo electrónico o los dos. Se guardan cifrados.',
  'apply.field.pastor.email.label': 'Correo electrónico de tu pastor',
  'apply.field.pastor.email.purpose':
    'Indica un correo electrónico, un número de teléfono o los dos. Se guardan cifrados.',
  'apply.field.service.label': 'Tu servicio en la iglesia o en la comunidad',
  'apply.field.service.purpose': 'Muestra al equipo la experiencia que aportas.',
  'apply.field.experienceChildren.label': 'Tu experiencia con niños',
  'apply.field.experienceChildren.purpose':
    'La misión trabaja con niños, así que el equipo necesita saber qué has hecho antes. Si aún no tienes experiencia, escríbelo.',
  'apply.field.earlierTrips.label': 'Viajes misioneros anteriores',
  'apply.field.earlierTrips.purpose':
    'Ayuda al equipo a colocarte donde tu experiencia sea más útil. Si este es tu primer viaje, escríbelo.',
  'apply.field.helpDuring.label': 'Cómo te gustaría ayudar durante la misión',
  'apply.field.helpDuring.purpose':
    'El equipo usa lo que elijas para planificar las actividades de cada día.',
  'apply.field.helpDuringOther.label': 'Otra forma de ayudar durante la misión',
  'apply.field.helpDuringOther.purpose': 'Describe la forma de ayudar que no está en la lista.',
  'apply.field.helpBefore.label': 'Cómo te gustaría ayudar antes de la misión',
  'apply.field.helpBefore.purpose':
    'Gran parte del trabajo se hace antes de salir; así el equipo sabe dónde puedes participar.',
  'apply.field.helpBeforeOther.label': 'Otra forma de ayudar antes de la misión',
  'apply.field.helpBeforeOther.purpose': 'Describe la forma de ayudar que no está en la lista.',
  'apply.field.serveWith.label': 'Me gustaría servir con…',
  'apply.field.serveWith.purpose':
    'Opcional. El equipo tiene en cuenta tu deseo al formar los equipos; no obliga a nadie.',
  'apply.field.preferredLocation.label': 'Lugar preferido',
  'apply.field.preferredLocation.purpose':
    'Opcional. El equipo tiene en cuenta tu deseo al asignarte un lugar; no obliga a nadie.',
  'apply.field.medical.hasNeeds.label':
    '¿Tienes necesidades médicas, alergias o una dieta especial?',
  'apply.field.medical.hasNeeds.purpose':
    'Para que el equipo pueda cuidarte durante la misión. Si respondes Sí, rellena al menos uno de los tres campos que aparecen. Estas respuestas se guardan cifradas.',
  'apply.field.medical.needs.label': 'Necesidades médicas',
  'apply.field.medical.needs.purpose':
    'Problemas de salud o medicamentos que el equipo debe conocer para cuidarte.',
  'apply.field.medical.allergies.label': 'Alergias',
  'apply.field.medical.allergies.purpose':
    'Alergias a alimentos, medicamentos o cualquier otra cosa, para poder evitarlas.',
  'apply.field.medical.diet.label': 'Dieta',
  'apply.field.medical.diet.purpose':
    'Lo que no puedes o no quieres comer, para planificar las comidas pensando en ti.',
  'apply.field.emergency.name.label': 'Nombre del contacto de emergencia',
  'apply.field.emergency.name.purpose':
    'La persona a la que el equipo llama si te pasa algo durante la misión.',
  'apply.field.emergency.relationship.label': 'Su relación contigo',
  'apply.field.emergency.relationship.purpose':
    'Dice al equipo a quién llama, por ejemplo a tu padre o tu madre, tu pareja o un amigo.',
  'apply.field.emergency.phoneCountry.label': 'Prefijo del país del teléfono de emergencia',
  'apply.field.emergency.phoneCountry.purpose':
    'El país del número de teléfono del contacto de emergencia, que da su prefijo internacional. Elígelo antes de escribir el número.',
  'apply.field.emergency.phone.label': 'Teléfono del contacto de emergencia',
  'apply.field.emergency.phone.purpose':
    'Un número en el que se le pueda localizar; tiene que ser distinto del tuyo.',
  'apply.field.guardian.name.label': 'Nombre del padre, la madre o el tutor',
  'apply.field.guardian.name.purpose':
    'Tienes menos de 18 años el primer día de la misión, así que un padre, una madre o un tutor debe dar su consentimiento a tu solicitud. Sus datos se guardan cifrados.',
  'apply.field.guardian.relationship.label': 'Su relación contigo',
  'apply.field.guardian.relationship.purpose':
    'Por ejemplo madre, padre o tutor legal. Dice al equipo quién da el consentimiento por ti. La relación se guarda cifrada.',
  'apply.field.guardian.phoneCountry.label':
    'Prefijo del país del teléfono de tu padre, madre o tutor',
  'apply.field.guardian.phoneCountry.purpose':
    'El país del número de teléfono de tu padre, madre o tutor, que da su prefijo internacional. Elígelo antes de escribir el número. Se guarda cifrado.',
  'apply.field.guardian.phone.label': 'Teléfono del padre, la madre o el tutor',
  'apply.field.guardian.phone.purpose':
    'El equipo puede registrar su consentimiento por teléfono. Indica un número de teléfono, un correo electrónico o los dos. Se guardan cifrados.',
  'apply.field.guardian.email.label': 'Correo electrónico del padre, la madre o el tutor',
  'apply.field.guardian.email.purpose':
    'Le enviamos a esta dirección un enlace para que pueda dar su consentimiento. Indica un correo electrónico, un número de teléfono o los dos. Se guardan cifrados.',
  'apply.field.guardian.locale.label': 'Su idioma',
  'apply.field.guardian.locale.purpose': 'El idioma del correo que le enviamos. Se guarda cifrado.',
  'apply.field.hasDependents.label': '¿Viajan niños contigo?',
  'apply.field.hasDependents.purpose':
    'Los niños que viajan contigo cuentan en las cifras y los pedidos del equipo.',
  'apply.field.dependent.name.label': 'Nombre del niño o la niña',
  'apply.field.dependent.name.purpose': 'Para que el equipo sepa quién viaja contigo.',
  'apply.field.dependent.age.label': 'Edad del niño o la niña',
  'apply.field.dependent.age.purpose':
    'Su edad el primer día de la misión, de 0 a 17 años, para que el equipo pueda planificar lo que necesita. Quien tenga 18 años o más se inscribe por su cuenta.',
  'apply.field.dependent.tshirtSize.label': 'Talla de camiseta del niño o la niña',
  'apply.field.dependent.tshirtSize.purpose':
    'Los niños que viajan contigo también cuentan en el pedido de camisetas.',
  'apply.field.consents.privacy.label': 'He leído el aviso de privacidad',
  'apply.field.consents.privacy.purpose':
    'Explica qué se hace con tus datos; tu solicitud solo se puede enviar después de leerlo.',
  'apply.field.consents.conduct.label': 'He leído las normas de participación y las cumpliré',
  'apply.field.consents.conduct.purpose':
    'Todas las personas que sirven en la misión aceptan las mismas normas.',
  'apply.field.consents.photo.label': 'Fotografías y grabaciones',
  'apply.field.consents.photo.purpose':
    'Dice al equipo si se pueden publicar imágenes en las que apareces.',
  'apply.field.consents.newsletter.label': 'Novedades por correo electrónico',
  'apply.field.consents.newsletter.purpose': 'Opcional. No lo marques si no quieres recibirlas.',
  'apply.option.helpDuring.teach_lessons': 'Enseñar lecciones bíblicas',
  'apply.option.helpDuring.teach_verses': 'Enseñar versículos para memorizar',
  'apply.option.helpDuring.crafts': 'Manualidades',
  'apply.option.helpDuring.sports': 'Deportes',
  'apply.option.helpDuring.games': 'Juegos',
  'apply.option.helpDuring.songs': 'Canciones y música',
  'apply.option.helpDuring.counsel_children': 'Aconsejar a los niños',
  'apply.option.helpDuring.chapel': 'Culto y alabanza',
  'apply.option.helpDuring.other': 'Otra cosa',
  'apply.option.helpBefore.prayer': 'Orar por la misión',
  'apply.option.helpBefore.games': 'Preparar juegos',
  'apply.option.helpBefore.skits': 'Preparar pequeñas obras de teatro',
  'apply.option.helpBefore.training_others': 'Formar a otros voluntarios',
  'apply.option.helpBefore.fundraising': 'Recaudar fondos',
  'apply.option.helpBefore.donations': 'Reunir donativos',
  'apply.option.helpBefore.other': 'Otra cosa',
  'apply.option.tshirtSizes.xs': 'Talla XS',
  'apply.option.tshirtSizes.s': 'Talla S',
  'apply.option.tshirtSizes.m': 'Talla M',
  'apply.option.tshirtSizes.l': 'Talla L',
  'apply.option.tshirtSizes.xl': 'Talla XL',
  'apply.option.tshirtSizes.xxl': 'Talla XXL',
  'apply.option.tshirtSizes.xxxl': 'Talla XXXL',
  'apply.option.tshirtFits.fitted': 'Corte entallado',
  'apply.option.tshirtFits.straight': 'Corte recto',
  'apply.option.childSizes.2-4': '2–4 años',
  'apply.option.childSizes.5-6': '5–6 años',
  'apply.option.childSizes.7-8': '7–8 años',
  'apply.option.childSizes.9-11': '9–11 años',
  'apply.option.childSizes.12-14': '12–14 años',
  'apply.option.languages.ro': 'Rumano',
  'apply.option.languages.en': 'Inglés',
  'apply.option.languages.es': 'Español',
  'apply.option.languages.ru': 'Ruso',
  'apply.option.languages.uk': 'Ucraniano',
  'apply.option.languages.fr': 'Francés',
  'apply.option.languages.de': 'Alemán',
  'apply.option.languages.it': 'Italiano',
  'apply.option.languages.hu': 'Húngaro',
  'apply.option.languages.other': 'Otro idioma',
  'apply.error.required': 'Rellena este campo.',
  'apply.error.too_long': 'Usa menos caracteres.',
  'apply.error.control_character':
    'Quita los tabuladores y otros caracteres especiales o invisibles.',
  'apply.error.markup': 'Pon un espacio después de cada signo < o quítalo.',
  'apply.error.not_a_date': 'Escribe una fecha que exista, por ejemplo 2008-07-15.',
  'apply.error.out_of_range': 'Usa un valor dentro del intervalo permitido.',
  'apply.error.unknown_option': 'Elige una de las opciones que se muestran.',
  'apply.error.too_few': 'Elige al menos una de las opciones.',
  'apply.error.too_many': 'Elige menos opciones.',
  'apply.error.not_a_phone':
    'Escribe un número de teléfono del país elegido, solo con cifras y sin el prefijo internacional.',
  'apply.error.not_an_email': 'Escribe la dirección de correo completa, sin espacios.',
  'apply.error.same_phone': 'Indica un número distinto de tu propio número de teléfono.',
  'apply.error.wrong_type': 'No se ha podido leer la respuesta. Rellena de nuevo el campo.',
  'apply.error.unknown_field':
    'El formulario ha cambiado. Vuelve a cargar la página e inténtalo de nuevo.',
  'apply.status.draft': 'Borrador, sin enviar',
  'apply.status.submitted': 'Enviada',
  'apply.status.in_review': 'En revisión',
  'apply.status.accepted': 'Aceptada',
  'apply.status.waitlisted': 'En lista de espera',
  'apply.status.declined': 'No aceptada esta vez',
  'apply.status.withdrawn': 'Retirada',
  'apply.given.pastor':
    'Los datos de tu pastor se indicaron el {date}. No se vuelven a mostrar; escríbelos todos de nuevo solo si quieres sustituirlos.',
  'apply.given.guardian':
    'Los datos de tu padre, madre o tutor se indicaron el {date}. No se vuelven a mostrar; escríbelos todos de nuevo solo si quieres sustituirlos.',
  'apply.given.on': 'Indicados el {date}',

  // Drafts for the legal review (I-09; docs/slices/P1-12.md, decision 18 and Open 4), as in English.
  'consent.photo.text':
    'Acepto que las fotografías y grabaciones en las que aparezco, tomadas durante la misión, sean publicadas por la organización en su sitio web y en sus comunicaciones. Si retiro este consentimiento, la retirada se aplica a lo que se publique a partir de entonces.',
  'consent.newsletter.text':
    'Quiero recibir por correo electrónico novedades sobre las próximas temporadas y actividades. Cada mensaje incluye un enlace para darme de baja al instante.',
  'consent.guardian_processing.text':
    'Como padre, madre o tutor legal de la persona menor nombrada arriba, acepto que la organización trate sus datos personales para esta solicitud y para la misión, incluidos los datos sobre su salud, que se guardan cifrados.',
  'consent.guardian_rules.text':
    'He leído las normas de participación de la misión y acepto que la persona menor nombrada arriba participe conforme a ellas.',
  'consent.guardian_photo.text':
    'Acepto que las fotografías y grabaciones en las que aparece la persona menor nombrada arriba, tomadas durante la misión, sean publicadas por la organización en su sitio web y en sus comunicaciones.',
  'consent.guardian_chat.text':
    'Acepto que la persona menor nombrada arriba use el chat de la misión. Una conversación entre dos personas en la que una de ellas tiene menos de 18 años está supervisada, y la pantalla lo indica.',

  // The session of `app` (docs/slices/P0-02c.md, part 2).
  'account.signedInAs': 'Has iniciado sesión como',
  'account.signOut': 'Cerrar sesión',
  'account.title': 'Tu cuenta',
  'account.text': 'Esta es la cuenta con la que has iniciado sesión.',
  'account.notAdmitted.title': 'Esta cuenta no está admitida aquí',
  'account.notAdmitted.text':
    'Este sitio solo admite las cuentas que figuran en la lista. No se ha abierto ninguna sesión.',
  'account.notAdmitted.back': 'Ir a la página principal',
  'admin.title': 'Administración',
  'admin.text': 'Los paneles de administración aparecerán aquí.',

  // The guardian's page (docs/slices/P1-12.md, part 2).
  'guardian.title': 'Consentimiento de un padre, una madre o un tutor',
  'guardian.intro':
    '{name} ha solicitado participar en {season}. Como {name} tiene menos de 18 años, la solicitud solo puede aceptarse con el consentimiento de su padre, su madre o su tutor legal.',
  'guardian.who':
    'Si no eres el padre, la madre o el tutor legal de {name}, no respondas en esta página.',
  'guardian.processing.title': 'Datos personales y de salud',
  'guardian.rules.title': 'Normas de participación',
  'guardian.rules.link': 'Lee las normas de participación',
  'guardian.photo.title': 'Fotografías y grabaciones',
  'guardian.photo.no':
    'Si eliges No, las fotografías y grabaciones en las que aparece la persona menor no se publican.',
  'guardian.chat.title': 'Chat de la misión',
  'guardian.chat.no': 'Si eliges No, el chat de la misión no se abre para la persona menor.',
  'guardian.agree': 'Estoy de acuerdo',
  'guardian.give': 'Dar consentimiento',
  'guardian.decline': 'Rechazar',
  'guardian.declineText':
    'Si no estás de acuerdo, elige Rechazar: todas las respuestas se registran entonces como consentimiento no dado. Sin este consentimiento, la solicitud no puede aceptarse.',
  'guardian.summary': 'Faltan algunas respuestas',
  'guardian.again': 'No se ha podido leer tu respuesta. Elige de nuevo uno de los dos botones.',
  'guardian.error.agree': 'Marca esta casilla para dar tu consentimiento, o elige Rechazar.',
  'guardian.error.choice': 'Elige sí o no.',
  'guardian.thanks.title': 'Gracias',
  'guardian.thanks.given': 'Se ha registrado tu consentimiento para {name}.',
  'guardian.thanks.declined':
    'Se ha registrado tu respuesta: no has dado tu consentimiento para {name}.',
  'guardian.thanks.close': 'Puedes cerrar esta página.',
  'guardian.gone.title': 'Este enlace ya no se puede usar',
  'guardian.gone.text':
    'Si aún tienes que responder, pide a la persona que se inscribió que solicite un enlace nuevo para ti.',
  'guardian.limit.title': 'Demasiados intentos',
  'guardian.limit.text': 'Espera unos minutos y vuelve a abrir el enlace.',
  'guardian.unavailable.title': 'Esta página no está disponible ahora',
  'guardian.unavailable.text': 'Vuelve a intentarlo más tarde.',

  // The frame of `app`'s pages (docs/slices/P1-12.md, part 2): the skip link, the mark, the language
  // switch and the footer's legal links.
  'app.frame.skip': 'Saltar al contenido',
  'app.frame.home': '{organisation}, página principal',
  'app.frame.language': 'Idioma',
  'app.frame.legal': 'Información legal',

  // The footer's social links (docs/slices/P1-15.md, decision 16): the group's title and each network's
  // name, the link's text.
  'footer.social': 'Síguenos',
  'footer.instagram': 'Instagram',
  'footer.facebook': 'Facebook',

  // The season editor of `app` (docs/slices/P1-01.md, part 2): the list, a new season, the season's page,
  // its state page and the regions (ruling 24). A key under `season.button.` or `region.button.` is drawn
  // as a button and keeps to 18 characters (ruling 31).
  'season.list.title': 'Temporadas',
  'season.list.intro': 'Cada temporada, su estado y el estado al que han llegado sus fechas.',
  'season.list.empty': 'Todavía no hay temporadas.',
  'season.list.caption': 'Temporadas',
  'season.list.name': 'Temporada',
  'season.list.state': 'Estado',
  'season.list.dates': 'Fechas',
  'season.list.due': 'Según sus fechas',
  'season.list.featured': 'Página principal',
  'season.list.isFeatured': 'Destacada',
  'season.list.notFeatured': 'No destacada',
  'season.list.noDates': 'Aún sin fechas',
  'season.list.opens': 'Las inscripciones se abren el {date}',
  'season.list.runs': 'Del {start} al {end}',
  'season.list.regions': 'Regiones y países',
  'season.button.new': 'Nueva temporada',
  'season.button.feature': 'Destacar',
  'season.button.unfeature': 'Dejar de destacar',
  'season.due.current': 'Donde la sitúan sus fechas',
  'season.due.draft': 'Un borrador solo avanza a mano',
  'season.due.final': 'Solo avanza a mano',
  'season.due.ahead': 'Sus fechas indican {state}',
  'season.due.pending': 'Avanza en la próxima ejecución del avance automático.',
  'season.due.off': 'Detenida: el avance automático está desactivado.',
  'season.due.held': 'Detenida por:',

  'season.state.draft': 'Borrador',
  'season.state.announced': 'Anunciada',
  'season.state.registration_open': 'Inscripciones abiertas',
  'season.state.preparation': 'Preparación',
  'season.state.in_mission': 'En misión',
  'season.state.thanks': 'Gracias',
  'season.state.archived': 'Archivada',

  'season.new.title': 'Nueva temporada',
  'season.new.intro':
    'Una temporada nueva empieza como borrador: nada de ella es público hasta que se anuncia.',
  'season.button.create': 'Crear temporada',
  'season.button.save': 'Guardar temporada',

  'season.page.title': 'Temporada: {name}',
  'season.page.back': 'Todas las temporadas',
  'season.page.inState': 'Estado: {state}',
  'season.page.toState': 'Estado e historial',
  'season.section.identity': 'Nombre y dirección',
  'season.section.dates': 'Fechas y hora',
  'season.section.training': 'Formación',
  'season.section.advance': 'Avance automático',
  'season.section.costs': 'Costes por región',
  'season.section.contacts': 'Contactos por región',
  'season.section.words': 'Palabras de cada estado',
  'season.section.hero': 'Imagen principal',

  'season.field.slug': 'Nombre en la dirección',
  'season.field.name': 'Nombre',
  'season.field.kind': 'Tipo',
  'season.field.time_zone': 'Zona horaria',
  'season.field.registration_opens_on': 'Se abren las inscripciones',
  'season.field.registration_closes_on': 'Se cierran las inscripciones',
  'season.field.training_day': 'Día de formación',
  'season.field.starts_on': 'Comienza la misión',
  'season.field.ends_on': 'Termina la misión',
  'season.field.evaluation_day': 'Día de evaluación',
  'season.field.start_hour': 'Hora de inicio',
  'season.field.training_venue': 'Lugar de la formación',
  'season.field.training_address': 'Dirección de la formación',
  'season.field.training_hour': 'Hora de la formación',
  'season.field.auto_advance': 'Avance automático',
  'season.field.featured': 'Destacada',
  'season.field.headline': 'Titular',
  'season.field.sentence': 'Frase',
  'season.field.amount_minor': 'Importe',
  'season.field.currency': 'Moneda',
  'season.field.note': 'Nota',
  'season.field.person_id': 'Contacto',
  'season.field.region': 'Región',
  'season.field.state': 'Estado',
  'season.field.hero_asset_id': 'Imagen principal',
  'season.field.hero_alt': 'Texto alternativo',
  'season.field.file': 'Archivo de imagen',
  'season.field.key': 'Clave',
  'season.field.position': 'Posición',
  'season.field.countries': 'Países',

  'season.hint.slug':
    'Letras minúsculas, cifras y guiones. Forma parte de la dirección y queda fijo cuando la temporada deja de ser un borrador.',
  'season.hint.slugFixed': 'Fijo desde que la temporada dejó de ser un borrador.',
  'season.hint.time_zone': 'Las fechas y horas de la temporada se leen en esta zona horaria.',
  'season.hint.start_hour':
    'Si lo dejas vacío, la misión empieza a las 10:00 en la zona horaria de la temporada.',
  'season.hint.amount':
    'Por ejemplo 150 o 150,50. Déjalo vacío para un coste descrito por su nota.',
  'season.hint.currency': 'Tres letras mayúsculas, por ejemplo EUR.',
  'season.hint.note': 'Se muestra junto al importe, o sola para una aportación voluntaria.',
  'season.hint.sentence': 'Opcional.',
  'season.hint.alt': 'Describe la imagen para quien no puede verla.',
  'season.hint.file': 'Una imagen JPEG, PNG, WebP o AVIF de 25 MB como máximo.',
  'season.language.en': 'Inglés',
  'season.language.ro': 'Rumano',
  'season.language.es': 'Español',
  'season.marker.missing': 'Falta: {language}',

  'season.advance.on': 'Activado: la temporada avanza sola cuando llegan sus fechas.',
  'season.advance.off': 'Desactivado: la temporada solo avanza cuando alguien cambia su estado.',
  'season.button.advanceOn': 'Activar',
  'season.button.advanceOff': 'Desactivar',

  'season.cost.none': 'Sin coste fijado.',
  'season.cost.voluntary': 'Voluntario: {note}',
  'season.button.saveCost': 'Guardar coste',
  'season.button.removeCost': 'Quitar coste',

  'season.contact.none': 'No se ha elegido ningún contacto.',
  'season.contact.current': 'Contacto: {name}',
  'season.contact.choose': 'Elige una persona',
  'season.contact.noCandidates':
    'No se puede elegir a nadie con un rol de equipo para esta región.',
  'season.button.saveContact': 'Guardar contacto',
  'season.button.removeContact': 'Quitar contacto',

  'season.words.intro':
    'Lo que dice la página principal mientras la temporada está en cada estado. Un estado sin palabras propias muestra las palabras predeterminadas.',
  'season.button.saveWords': 'Guardar palabras',

  'season.hero.none': 'No hay ninguna imagen.',
  'season.hero.current': 'La imagen actual',
  'season.hero.preview': 'Una vista previa de la imagen principal',
  'season.hero.decorative': 'Decorativa: no necesita texto alternativo',
  'season.hero.asset.pending': 'En preparación',
  'season.hero.asset.ready': 'Lista',
  'season.hero.asset.failed': 'No se ha podido leer',
  'season.hero.assetState': 'Imagen: {state}',
  'season.hero.uploadTitle': 'Subir una imagen',
  'season.hero.uploadDraft': 'La imagen pasa a ser la principal en cuanto se sube.',
  'season.hero.uploadPublic':
    'La temporada es pública: la imagen subida se guarda aparte hasta que elijas usarla.',
  'season.hero.stored': 'La imagen subida',
  'season.hero.waiting': 'Vuelve a cargar esta página dentro de un momento para ver si está lista.',
  'season.button.saveAlt': 'Guardar texto',
  'season.button.removeHero': 'Quitar imagen',
  'season.button.upload': 'Subir imagen',
  'season.button.useHero': 'Usar esta imagen',

  'season.statePage.title': 'Estado de {name}',
  'season.statePage.current': 'Estado actual: {state}',
  'season.statePage.back': 'Volver a la temporada',
  'season.statePage.next': 'Estado siguiente',
  'season.statePage.none': 'Una temporada archivada ya no avanza.',
  'season.statePage.blocked':
    'Este cambio espera a que se resuelvan los elementos que lo bloquean.',
  'season.statePage.ready': 'Nada impide este cambio.',
  'season.statePage.blocking': 'Bloqueos',
  'season.statePage.warnings': 'Avisos',
  'season.statePage.warningsNote': 'Puedes continuar: cada aviso tiene una alternativa.',
  'season.statePage.changed': 'Avisos de este cambio',
  'season.statePage.history': 'Historial',
  'season.statePage.noHistory': 'El estado aún no ha cambiado.',
  'season.statePage.from': 'De',
  'season.statePage.to': 'A',
  'season.statePage.by': 'Por',
  'season.statePage.when': 'Cuándo',
  'season.statePage.person': 'Una persona',
  'season.statePage.automatic': 'Automático',
  'season.button.announced': 'Anunciar',
  'season.button.registration_open': 'Abrir inscripción',
  'season.button.preparation': 'Cerrar inscripción',
  'season.button.in_mission': 'Iniciar la misión',
  'season.button.thanks': 'Pasar a Gracias',
  'season.button.archived': 'Archivar',

  'season.item.date_missing': 'Falta una fecha.',
  'season.item.form_unpublished': 'No hay ningún formulario de solicitud publicado.',
  'season.item.form_sensitive_file':
    'El formulario de solicitud pide un archivo en un campo sensible.',
  'season.item.privacy_unpublished': 'La página de privacidad no está publicada.',
  'season.item.name_untranslated': 'El nombre no está traducido.',
  'season.item.words_missing': 'El estado no tiene un titular propio en inglés.',
  'season.item.words_untranslated': 'Las palabras del estado no están traducidas.',
  'season.item.cost_missing': 'Una región no tiene coste.',
  'season.item.contact_missing': 'Una región no tiene contacto.',
  'season.item.training_missing': 'Falta un dato de la formación.',
  'season.item.evaluation_missing': 'Falta el día de evaluación.',
  'season.item.start_hour_default': 'Sin hora de inicio: la misión empieza a las 10:00.',
  'season.item.hero_missing': 'No hay ninguna imagen principal.',
  'season.item.hero_not_ready': 'La imagen principal no está lista.',
  'season.item.form_untranslated': 'El formulario de solicitud no está traducido.',
  'season.item.block_untranslated': 'Un bloque de una página no está traducido.',
  'season.item.variable_unknown': 'Una página nombra una variable que no existe.',
  'season.item.variable_unresolved':
    'Una página nombra una variable a la que esta temporada no da ningún valor.',
  'season.item.resource_untagged': 'Un recurso no pertenece a ninguna temporada.',
  'season.item.other': 'Un elemento de la comprobación: {code}.',
  'season.itemPart.field': 'Campo',
  'season.itemPart.page': 'Página',
  'season.itemPart.block': 'Bloque',
  'season.itemPart.locale': 'Idioma',
  'season.itemPart.region': 'Región',
  'season.itemPart.variable': 'Variable',
  'season.itemPart.resource': 'Recurso',
  'season.itemPart.question': 'Pregunta',

  'season.done.create': 'Se ha creado la temporada.',
  'season.done.save': 'Se ha guardado la temporada.',
  'season.done.cost.set': 'Se ha guardado el coste.',
  'season.done.cost.remove': 'Se ha quitado el coste.',
  'season.done.contact.set': 'Se ha guardado el contacto.',
  'season.done.contact.remove': 'Se ha quitado el contacto.',
  'season.done.words.set': 'Se han guardado las palabras.',
  'season.done.hero.alt': 'Se ha guardado el texto alternativo.',
  'season.done.hero.remove': 'Se ha quitado la imagen principal.',
  'season.done.hero.upload': 'Se ha subido la imagen y es ya la imagen principal.',
  'season.done.hero.stored': 'Se ha subido la imagen. Se usará cuando esté lista y la elijas.',
  'season.done.hero.use': 'La imagen es ahora la imagen principal.',
  'season.done.auto_advance': 'Se ha cambiado el avance automático.',
  'season.done.state': 'Se ha cambiado el estado.',
  'season.done.feature': 'Se ha cambiado la temporada de la página principal.',
  'season.done.region.save': 'Se ha guardado la región.',

  'season.error.type': 'Ese archivo no es una imagen que este sitio acepte.',
  'season.error.not_ready':
    'La imagen aún no está lista. Vuelve a intentarlo dentro de un momento.',
  'season.error.not_found': 'Esa temporada o esa imagen ya no existe.',
  'season.error.failed': 'No se ha podido leer la imagen. Prueba con otro archivo.',
  'season.error.stale':
    'Otra persona ha cambiado esta temporada mientras tanto. Aquí la tienes tal como está ahora: vuelve a hacer tu cambio.',
  'season.error.not_allowed': 'No puedes hacer este cambio.',
  'season.error.invalid':
    'No se ha podido hacer ese cambio: un valor no es de los que acepta esta temporada.',

  'season.refused.invalid': 'Hay campos que revisar.',
  'season.refused.form': 'No se ha podido leer el formulario. Vuelve a intentarlo.',
  'season.refused.not_ready': 'Queda un bloqueo, así que no se ha hecho el cambio.',
  'season.refused.missing': 'No existe esa temporada.',
  'season.fault.blank': 'Rellena este campo.',
  'season.fault.too_long': 'Es demasiado largo.',
  'season.fault.format': 'No tiene la forma esperada.',
  'season.fault.order': 'Esta fecha no está en orden con las demás.',
  'season.fault.unknown': 'No es un valor que el sitio conozca.',
  'season.fault.repeated': 'Hay un valor repetido.',
  'season.fault.markup':
    'Quita los signos < y >: no se acepta un texto que parezca código de marcado.',
  'season.fault.control_character':
    'Quita el carácter que no se puede guardar aquí, como un salto de línea en un campo de una sola línea.',
  'season.fault.candidate': 'Esta persona no se puede elegir para la región.',
  'season.fault.invalid': 'Revisa este campo.',
  'season.fault.taken':
    'Otra región ya tiene esta clave. Elige otra o cambia esa región en su propio formulario.',

  'region.title': 'Regiones',
  'region.intro':
    'Las regiones en su orden. Una temporada tiene un coste y un contacto para cada una, y el país de quien visita indica al sitio cuál es su región.',
  'region.empty': 'Todavía no hay regiones.',
  'region.add': 'Añadir una región',
  'region.edit': 'Región {key}',
  'region.key': 'Clave',
  'region.keyHint':
    'Letras minúsculas, cifras y guiones, empezando por una letra. Queda fija una vez guardada.',
  'region.name': 'Nombre',
  'region.position': 'Posición',
  'region.positionHint': 'Un número menor va primero.',
  'region.countries': 'Países',
  'region.countriesHint':
    'Códigos de dos letras separados por espacios, por ejemplo RO MD. Un país indicado aquí pasa a esta región; para sacarlo, indícalo en otra región.',
  'region.noCountries': 'Ningún país.',
  'region.button.save': 'Guardar región',
  'season.fault.both':
    'Desmarca la casilla o borra el texto alternativo: una imagen es decorativa o está descrita.',
  'season.field.decorative': 'Decorativa',
  'season.section.season': 'Nombre, fechas y formación',
  // docs/slices/P1-04.md, part 2: the page editor, its list and its actions.
  'content.language.en': 'Inglés',
  'content.language.ro': 'Rumano',
  'content.language.es': 'Español',
  'content.marker.missing': 'Falta: {language}',

  'content.page.home': 'Página principal',
  'content.page.about': 'Quiénes somos',
  'content.page.mission': 'La misión',
  'content.page.resources': 'Recursos',
  'content.page.rules': 'Normas',
  'content.page.calendar': 'Calendario',
  'content.page.get-involved': 'Participa',
  'content.page.contact': 'Contacto',
  'content.page.privacy': 'Privacidad',
  'content.page.terms': 'Condiciones',

  'content.type.hero': 'Portada',
  'content.type.facts': 'Datos',
  'content.type.story': 'Historia',
  'content.type.numbers': 'Cifras',
  'content.type.steps': 'Pasos',
  'content.type.donate': 'Donativos',
  'content.type.questions': 'Preguntas',
  'content.type.call_to_action': 'Llamada a la acción',
  'content.type.rich_text': 'Texto con formato',
  'content.type.people': 'Personas',
  'content.type.rule_cards': 'Tarjetas de normas',
  'content.type.unknown': 'Tipo desconocido',

  'content.list.title': 'Páginas',
  'content.list.intro':
    'Las páginas del sitio público. Abre una página para cambiar su borrador, verlo en vista previa y publicarlo.',
  'content.list.caption': 'Páginas, su versión actual, su borrador y las traducciones que faltan',
  'content.list.page': 'Página',
  'content.list.current': 'Versión actual',
  'content.list.draft': 'Borrador',
  'content.list.missing': 'Traducciones que faltan',
  'content.list.revision': 'Versión {number}, publicada el {time}',
  'content.list.notPublished': 'Sin publicar',
  'content.list.hasDraft': 'Guardado el {time}',
  'content.list.noDraft': 'Sin borrador',
  'content.list.missingCounts': 'Rumano {ro}, español {es}',
  'content.list.noneMissing': 'Ninguna',

  'content.editor.title': '{page}: editor de la página',
  'content.editor.back': 'Todas las páginas',
  'content.editor.history': 'Historial',
  'content.editor.current': 'Versión actual: {number}, publicada el {time}.',
  'content.editor.notPublished': 'Esta página aún no está publicada.',
  'content.editor.noDraftTitle': 'Sin borrador',
  'content.editor.noDraft':
    'Para cambiar esta página, abre un borrador. Parte de la versión actual, y el sitio muestra la versión actual hasta que se publique el borrador.',
  'content.editor.draftTitle': 'Borrador',
  'content.editor.draft': 'Guardado el {time}.',
  'content.editor.missing': 'Traducciones que faltan: rumano {ro}, español {es}.',
  'content.editor.noneMissing': 'No falta ninguna traducción.',
  'content.editor.previews': 'Vistas previas del borrador',
  'content.editor.preview': 'Vista previa: {language}',
  'content.editor.publishHint':
    'Al publicar, el borrador pasa a ser la página que muestra el sitio. Que falte un texto en rumano o en español no lo impide: en su lugar se muestra el texto en inglés.',
  'content.editor.blocks': 'Bloques',
  'content.editor.empty': 'El borrador aún no tiene bloques.',
  'content.editor.full': 'La página tiene {max} bloques, el máximo que admite.',

  'content.block.heading': '{type}, bloque {place}',
  'content.add.first': 'Bloque que añadir al principio',
  'content.add.after': 'Bloque que añadir después de este',

  'content.field.headline': 'Titular',
  'content.field.sentence': 'Frase',
  'content.field.picture': 'Imagen',
  'content.field.link': 'Enlace',
  'content.field.heading': 'Encabezado',
  'content.field.label': 'Etiqueta',
  'content.field.value': 'Valor',
  'content.field.words': 'Palabras',
  'content.field.figure': 'Cifra',
  'content.field.text': 'Texto',
  'content.field.question': 'Pregunta',
  'content.field.answer': 'Respuesta',
  'content.field.line': 'Línea',
  'content.field.action': 'Acción',
  'content.field.actionKind': 'Qué hace el botón',
  'content.field.body': 'Texto',
  'content.field.name': 'Nombre',
  'content.field.role': 'Función',
  'content.field.region': 'Región',
  'content.field.title': 'Título',
  'content.field.tone': 'Tipo de tarjeta',
  'content.field.facts': 'Datos',
  'content.field.scenes': 'Escenas',
  'content.field.figures': 'Cifras',
  'content.field.steps': 'Pasos',
  'content.field.questions': 'Preguntas',
  'content.field.people': 'Personas',
  'content.field.cards': 'Tarjetas',
  'content.field.items': 'Elementos',
  'content.field.alt': 'Texto alternativo',
  'content.field.href': 'Dirección',

  'content.item.fact': 'Dato {number}',
  'content.item.scene': 'Escena {number}',
  'content.item.figure': 'Cifra {number}',
  'content.item.step': 'Paso {number}',
  'content.item.question': 'Pregunta {number}',
  'content.item.person': 'Persona {number}',
  'content.item.card': 'Tarjeta {number}',
  'content.item.rule': 'Elemento {number}',
  'content.item.new': '{item}, por añadir',
  'content.item.remove': 'Quitar este elemento al guardar el bloque',

  'content.tone.do': 'Permitido',
  'content.tone.dont': 'No permitido',
  'content.tone.bring': 'Qué llevar',
  'content.tone.note': 'Nota',

  'content.action.apply': 'Inscribirse',
  'content.action.donate': 'Donar',
  'content.action.link': 'Un enlace',

  'content.hint.limit': 'Como máximo {max} caracteres en cada idioma.',
  'content.hint.plain':
    'Como máximo {max} caracteres, escritos una sola vez para todos los idiomas.',
  'content.hint.required': 'El texto en inglés es necesario para publicar.',
  'content.hint.richText':
    'Deja una línea en blanco entre párrafos. Una línea que empieza por ## o ### es un encabezado; por -, un elemento de una lista; por 1., un elemento de una lista numerada. Escribe **negrita**, _énfasis_ y [texto](dirección).',
  'content.hint.figure': 'Un número entero, escrito en cifras. Una cifra de 0 no se muestra.',
  'content.hint.count': 'De {min} a {max} para publicar.',
  'content.hint.newItem':
    'Si rellenas este elemento, se añade al guardar el bloque; si lo dejas vacío, no se añade.',
  'content.hint.link':
    'Rellena la etiqueta y la dirección, o deja las dos vacías para no poner ningún enlace.',
  'content.hint.href':
    'Una dirección que empiece por https://, o una ruta de este sitio que empiece por /, como /about.',
  'content.hint.action': 'La etiqueta y la dirección se usan cuando el botón es un enlace.',
  'content.hint.alt':
    'Lo que muestra la imagen, para quien no puede verla. Como máximo {max} caracteres en cada idioma; el texto en inglés es necesario para publicar, salvo que la imagen sea decorativa.',
  'content.hint.decorative':
    'Marca la casilla cuando la imagen no añada nada a las palabras que la rodean, y deja vacío su texto alternativo.',
  'content.hint.file': 'Una imagen JPEG, PNG, WebP o AVIF. Se añade al borrador en cuanto se sube.',
  'content.hint.replace': 'Una imagen nueva sustituye a esta en el borrador.',
  'content.hint.uploadLater': 'Guarda primero el bloque; después podrás subir su imagen.',

  'content.picture.none': 'Aún no hay imagen.',
  'content.picture.processing': 'En preparación',
  'content.picture.failedTag': 'Fallida',
  'content.picture.failed': 'No se ha podido leer la imagen. Sube otro archivo.',
  'content.picture.preview': 'Vista previa de la imagen',
  'content.picture.decorative': 'Decorativa',
  'content.picture.remove': 'Quitar la imagen al guardar el bloque',
  'content.picture.file': 'Archivo de imagen',

  'content.left.notCarried':
    'Estos bloques de la versión ya no son válidos, y el borrador no los contiene:',
  'content.left.leftOut':
    'Estos bloques guardados del borrador ya no son válidos y se dejan fuera. Al guardar cualquier bloque se descartan, y después se puede publicar el borrador:',
  'content.left.block': '{type} ({key})',
  'content.left.noKey': 'sin clave',

  'content.confirm.discard':
    '¿Descartar el borrador? Sus cambios se pierden, y el sitio sigue mostrando la versión actual.',
  'content.confirm.restore':
    '¿Restaurar la versión {number}? Sustituye al borrador, y los cambios del borrador se pierden.',
  'content.confirm.keep': 'Mantener borrador',

  'content.button.open': 'Editar la página',
  'content.button.save': 'Guardar bloque',
  'content.button.add': 'Añadir bloque',
  'content.button.up': 'Mover arriba',
  'content.button.down': 'Mover abajo',
  'content.button.remove': 'Quitar bloque',
  'content.button.discard': 'Descartar borrador',
  'content.button.replace': 'Sustituir borrador',
  'content.button.publish': 'Publicar',
  'content.button.upload': 'Subir imagen',

  'content.done.open': 'Se ha abierto el borrador.',
  'content.done.save': 'Se ha guardado el bloque.',
  'content.done.add': 'Se ha añadido el bloque.',
  'content.done.move': 'Se ha movido el bloque.',
  'content.done.remove': 'Se ha quitado el bloque.',
  'content.done.discard': 'Se ha descartado el borrador.',
  'content.done.restore': 'Se ha restaurado la versión en el borrador.',
  'content.done.publish': 'Se ha publicado la página.',

  'content.refused.invalid': 'Hay campos que revisar.',
  'content.refused.stale':
    'Otra persona ha cambiado este borrador mientras tanto. Aquí lo tienes tal como está ahora: vuelve a hacer tu cambio.',
  'content.refused.no_draft': 'Esta página no tiene borrador ahora. Abre uno para cambiarla.',
  'content.refused.not_a_draft': 'Esa versión está publicada, y una versión publicada no cambia.',
  'content.refused.not_ready':
    'Una imagen del borrador aún no está lista, así que no se ha publicado la página. Vuelve a intentarlo dentro de un momento:',
  'content.refused.not_found': 'No existe esa página, ese bloque o esa versión.',
  'content.refused.not_allowed': 'No puedes hacer este cambio.',
  'content.refused.form': 'No se ha podido leer el formulario. Vuelve a intentarlo.',
  'content.refused.page': 'La página en su conjunto:',

  'content.fault.blank': 'Rellena este campo.',
  'content.fault.too_long': 'Es demasiado largo.',
  'content.fault.too_few': 'Esta lista necesita más elementos para publicarse.',
  'content.fault.too_many': 'Esta lista tiene demasiados elementos.',
  'content.fault.markup':
    'Quita los signos < y >: no se acepta un texto que parezca código de marcado.',
  'content.fault.control_character':
    'Quita el carácter que no se puede guardar aquí, como un salto de línea en un campo de una sola línea.',
  'content.fault.link':
    'Usa una dirección que empiece por https://, o una ruta de este sitio que empiece por /.',
  'content.fault.type': 'No es un valor que acepte este bloque.',
  'content.fault.duplicate_key': 'Dos bloques o dos elementos tienen la misma clave.',
  'content.fault.position': 'Una portada solo puede ser el primer bloque de una página.',
  'content.fault.too_large': 'La página es demasiado grande. Acorta un texto o quita un bloque.',
  'content.fault.not_ready': 'La imagen aún no está lista.',
  'content.fault.format': 'No tiene la forma esperada.',
  'content.fault.both':
    'Desmarca la casilla o borra el texto alternativo: una imagen es decorativa o está descrita.',
  'content.fault.invalid': 'Revisa este campo.',
  // docs/slices/P1-04.md, part 2: the preview, the history and the upload's answers.
  'content.done.upload':
    'Se ha subido la imagen. Aparece como «En preparación» hasta que esté lista.',
  'content.error.type': 'Ese archivo no es una imagen que este sitio acepte. Elige otro archivo.',
  'content.error.stale':
    'Otra persona ha cambiado este borrador desde que lo abriste, así que no se ha guardado la imagen. Vuelve a subirla en el borrador tal como está ahora.',
  'content.error.no_draft':
    'Esta página no tiene borrador ahora, así que no se ha guardado la imagen. Abre uno y súbela después.',
  'content.error.not_found':
    'Ese bloque o esa imagen ya no está en el borrador, así que no se ha guardado la imagen.',
  'content.error.failed': 'No se ha podido almacenar la imagen. Vuelve a intentarlo.',

  'content.back.editor': 'Volver al editor',

  'content.preview.title': 'Vista previa: {page}',
  'content.preview.tag': 'Vista previa',
  'content.preview.draft': 'Borrador, guardado el {time}.',
  'content.preview.revision': 'Versión {number}, publicada el {time}.',
  'content.preview.language': 'Idioma: {language}.',
  'content.preview.languages': 'Esta vista previa en cada idioma',
  'content.preview.draftNote':
    'El borrador se muestra tal como está guardado: un texto aún sin escribir y una imagen todavía en preparación no se muestran.',
  'content.preview.leftOut':
    'Estos bloques se dejan fuera de la vista previa, como los dejaría fuera el sitio público:',
  'content.preview.empty': 'Aún no hay nada que mostrar en esta página.',

  'content.history.title': '{page}: historial',
  'content.history.intro':
    'Cada versión publicada de esta página, de la más reciente a la más antigua. Restaurar una versión copia sus bloques en el borrador, que luego se publica como cualquier borrador. Las horas están en UTC.',
  'content.history.restoreHint': 'Restaurar una versión abre un borrador con sus bloques.',
  'content.history.restoreAsks':
    'Esta página tiene un borrador: el editor pregunta antes de que una versión restaurada lo sustituya.',
  'content.history.none': 'Esta página aún no se ha publicado, así que no tiene versiones.',
  'content.history.caption':
    'Versiones publicadas de la página, de la más reciente a la más antigua',
  'content.history.revision': 'Versión',
  'content.history.published': 'Publicada',
  'content.history.actions': 'Acciones',
  'content.history.number': 'Versión {number}',
  'content.history.currentNumber': 'Versión {number} (actual)',
  'content.history.preview': 'Vista previa',
  'content.button.restore': 'Restaurar',

  // docs/slices/P1-02.md, part 2: the second-factor page, `/auth/failed` and the roles screen.
  'account.secondFactor.title': 'Segundo paso de inicio de sesión',
  'account.secondFactor.back': 'Volver a tu cuenta',
  'account.secondFactor.why.title': 'Por qué se pide',
  'account.secondFactor.why.text':
    'Un rol de equipo da acceso a datos personales de solicitantes y misioneros. Para usarlo, inicias sesión con un segundo paso además de tu contraseña: un código de una aplicación de autenticación o una llave de acceso.',
  'account.secondFactor.why.how':
    'Al volver a iniciar sesión se te pide ese paso. Si tu cuenta aún no tiene ninguno, la página de inicio de sesión te deja añadir uno primero y luego te trae de vuelta aquí.',
  'account.secondFactor.action': 'Iniciar sesión',
  'account.secondFactor.actionHint': 'Tus roles que lo esperan se activan cuando vuelvas.',
  'account.secondFactor.done': 'Has iniciado sesión con un segundo paso.',
  'account.secondFactor.enrolled': 'Tu cuenta tiene un segundo paso de inicio de sesión.',
  'account.secondFactor.activated.title': 'Roles ya activos',
  'account.secondFactor.activated.text':
    'Estos roles esperaban un segundo paso de inicio de sesión. Ya están activos:',
  'account.secondFactor.waiting.title': 'Roles en espera',
  'account.secondFactor.waiting.text':
    'Estos roles esperan hasta que inicies sesión con un segundo paso:',
  'account.secondFactor.none': 'Ningún rol tuyo espera un segundo paso de inicio de sesión.',
  'account.secondFactor.unknown':
    'No se ha podido preguntar al servicio de inicio de sesión si tu cuenta tiene un segundo paso. Vuelve a intentarlo dentro de unos minutos.',
  'account.secondFactor.item': '{role}, {scope}',
  'account.secondFactor.scope.org': 'para la organización',
  'account.secondFactor.scope.season': 'para la temporada {name}',
  'account.secondFactor.scope.region': 'para la región {name}',
  'account.secondFactor.failed.title': 'El inicio de sesión no terminó',
  'account.secondFactor.failed.text': 'El inicio de sesión se detuvo antes de que entraras.',
  'account.secondFactor.failed.staff':
    'Los roles de equipo necesitan un segundo paso de inicio de sesión además de tu contraseña. Si el inicio de sesión te lo pidió, vuelve a iniciar sesión y completa ese paso.',
  'account.secondFactor.failed.signIn': 'Iniciar sesión',
  'account.secondFactor.failed.link': 'Sobre el segundo paso de inicio de sesión',

  'roles.title': 'Roles',
  'roles.intro':
    'Quién tiene qué rol en la organización, sus regiones y sus temporadas. Los roles de una temporada se cambian en la pantalla de roles de esa temporada.',
  'roles.seasonTitle': 'Roles: {season}',
  'roles.seasonIntro': 'Quién tiene qué rol en esta temporada.',
  'roles.seasonMissing': 'No se encuentra la temporada',
  'roles.seasonMissingText': 'No hay ninguna temporada en esta dirección.',
  'roles.back.season': 'Volver a la temporada',
  'roles.grant.title': 'Asignar un rol',
  'roles.grant.intro':
    'La persona tiene que haber iniciado sesión aquí una vez. Un rol de equipo espera hasta que su cuenta tenga un segundo paso de inicio de sesión; se le avisa por correo electrónico.',
  'roles.grant.none': 'No hay ningún rol que puedas asignar aquí.',
  'roles.stepUp.text':
    'Para asignar, cambiar o revocar un rol, confirma que eres tú con tu segundo paso de inicio de sesión. La confirmación dura 15 minutos.',
  'roles.stepUp.link': 'Confirma que eres tú',
  'roles.field.email': 'Correo electrónico',
  'roles.field.emailHint':
    'La dirección con la que la persona inicia sesión. Esta pantalla no la guarda.',
  'roles.field.role': 'Rol',
  'roles.field.chooseRole': 'Elige un rol',
  'roles.field.scope': 'Dónde',
  'roles.field.scopeHint': 'El lugar en el que se tiene el rol.',
  'roles.field.end': 'Último día (opcional)',
  'roles.field.endHint':
    'El rol termina cuando acaba este día ({zone}). Déjalo vacío para que no tenga final.',
  'roles.field.endChangeHint':
    'El rol termina cuando acaba este día ({zone}). Vacíalo para quitar el final.',
  'roles.field.reason': 'Motivo (opcional)',
  'roles.field.reasonHint': 'Una sola línea, guardada con el rol y mostrada en su historial.',
  'roles.button.grant': 'Asignar rol',
  'roles.button.end': 'Guardar último día',
  'roles.button.revoke': 'Revocar rol',
  'roles.revoke.hint': 'Revocar termina el rol ahora. Se queda en el historial.',
  'roles.list.title': 'Roles actuales',
  'roles.list.allTitle': 'Todos los roles, con historial',
  'roles.list.showAll': 'Mostrar el historial',
  'roles.list.showStanding': 'Mostrar solo los roles actuales',
  'roles.list.empty': 'Nadie tiene un rol aquí.',
  'roles.list.since': 'Desde',
  'roles.list.end': 'Final',
  'roles.list.noEnd': 'Sin final',
  'roles.list.lastDay': 'Después del {day} ({zone})',
  'roles.list.endsAt': '{time} ({zone})',
  'roles.list.grantedBy': 'Asignado por',
  'roles.list.reason': 'Motivo',
  'roles.list.revoked': 'Revocado',
  'roles.list.revokedBy': 'Por {name}, {time} ({zone})',
  'roles.list.toSeason': 'Cámbialo en la pantalla de roles de la temporada {season}',
  'roles.list.toSeasonUnnamed': 'Cámbialo en la pantalla de roles de su temporada',
  'roles.state.active': 'Activo',
  'roles.state.waiting': 'En espera de un segundo paso de inicio de sesión',
  'roles.state.revoked': 'Revocado',
  'roles.state.ended': 'Terminado',
  'roles.person.unknown': 'Alguien que no puedes ver',
  'roles.person.system': 'La plataforma',
  'roles.scope.org': 'Toda la organización',
  'roles.scope.season': 'Temporada: {name}',
  'roles.scope.region': 'Región: {name}',
  'roles.scope.unknown': 'Un lugar que no puedes ver',
  'roles.role.system_admin': 'Administrador del sistema',
  'roles.role.director': 'Director',
  'roles.role.coordinator': 'Coordinador',
  'roles.role.treasurer': 'Tesorero',
  'roles.role.regional_coordinator': 'Coordinador regional',
  'roles.role.editor': 'Redactor',
  'roles.role.team_leader': 'Líder de equipo',
  'roles.role.assistant_leader': 'Líder adjunto',
  'roles.role.missionary': 'Misionero',
  'roles.role.alumni': 'Antiguo participante',
  'roles.role.applicant': 'Solicitante',
  'roles.done.grant': 'Se ha asignado el rol y está activo.',
  'roles.done.grantWaiting':
    'Se ha asignado el rol. Espera hasta que la persona añada un segundo paso de inicio de sesión, y se le ha enviado un correo electrónico sobre ello.',
  'roles.done.grantUnsent':
    'Se ha asignado el rol. Espera hasta que la persona añada un segundo paso de inicio de sesión, pero no se ha podido enviar el correo electrónico sobre ello: avísale tú.',
  'roles.done.end': 'Se ha guardado el final del rol.',
  'roles.done.revoke': 'Se ha revocado el rol. Se queda en el historial.',
  'roles.refused.invalid': 'No se ha cambiado nada. Revisa los campos de abajo.',
  'roles.refused.form':
    'No se ha podido leer el formulario. No se ha cambiado nada. Vuelve a intentarlo.',
  'roles.refused.notFound': 'Este rol no está en esta pantalla. No se ha cambiado nada.',
  'roles.refused.alreadyHeld':
    'Esta persona ya tiene este rol aquí, o lo tiene en espera. Para que dure más, cambia su final.',
  'roles.refused.lastSystemAdmin':
    'Debe quedar al menos un Administrador del sistema sin final. No se ha cambiado nada.',
  'roles.refused.ended':
    'Este rol ha terminado o se ha revocado, y ya no cambia. Para darlo otra vez, asígnalo como un rol nuevo.',
  'roles.refused.self': 'Nadie asigna, cambia ni revoca un rol propio.',
  'roles.refused.automatic': 'Este rol se deriva de otra cosa y nunca se asigna a mano.',
  'roles.refused.notInTable': 'Tus roles no te permiten asignar, cambiar ni revocar este rol aquí.',
  'roles.refused.scopeNotStored': 'Todavía no se pueden asignar roles en este tipo de lugar.',
  'roles.refused.secondFactor':
    'Esto necesita una sesión con un segundo paso de inicio de sesión. Vuelve a iniciar sesión con él y luego inténtalo de nuevo.',
  'roles.fault.email': 'Escribe una dirección de correo electrónico.',
  'roles.fault.notFound':
    'No hay una única cuenta con este correo electrónico. Comprueba la dirección con la persona.',
  'roles.fault.personUnknown':
    'Esta cuenta nunca ha iniciado sesión aquí. Pide a la persona que inicie sesión una vez y luego asigna el rol.',
  'roles.fault.role': 'Elige uno de los roles de la lista.',
  'roles.fault.scope': 'Elige un lugar en el que se pueda tener este rol.',
  'roles.fault.day': 'Escribe el día como una fecha.',
  'roles.fault.end': 'Elige un día que aún no haya terminado.',
  'roles.fault.reason': 'Deja el motivo en una sola línea de 500 caracteres como máximo.',
  // docs/slices/P1-08.md, part 2: the administration of the resources.
  'resources.admin.language.en': 'Inglés',
  'resources.admin.language.ro': 'Rumano',
  'resources.admin.language.es': 'Español',
  'resources.admin.marker.missing': 'Falta: {language}',
  'resources.admin.fault.invalid': 'Revisa este campo.',

  'resources.admin.list.title': 'Recursos',
  'resources.admin.list.intro':
    'Las lecciones, las canciones, los documentos de planificación y los juegos del sitio público. Abre un recurso para cambiarlo y publicarlo.',
  'resources.admin.list.empty': 'Todavía no hay recursos. Crea el primero.',
  'resources.admin.list.nothing': 'Ningún recurso coincide con estos filtros.',
  'resources.admin.list.noMoves':
    'Para cambiar el orden, muestra todas las temporadas y los recursos publicados o no: un recurso se mueve entre todos los de su tipo.',
  'resources.admin.list.resource': 'Recurso',
  'resources.admin.list.languages': 'Idiomas',
  'resources.admin.list.noItem': 'Ninguno todavía',
  'resources.admin.list.order': 'Orden',
  'resources.admin.filter.name': 'Filtrar los recursos',
  'resources.admin.filter.season': 'Temporada',
  'resources.admin.filter.published': 'Estado',
  'resources.admin.filter.either': 'Publicados o no',
  'resources.admin.filter.clear': 'Mostrar todos los recursos',
  'resources.admin.season.none': 'Sin temporada',
  'resources.admin.season.draft': 'no se muestra hasta que se anuncie',
  'resources.admin.state.published': 'Publicado',
  'resources.admin.state.unpublished': 'Sin publicar',

  'resources.admin.new.title': 'Nuevo recurso',
  'resources.admin.new.intro':
    'Un recurso nuevo no está publicado. Sus archivos, enlaces y temporadas se añaden en su propia página.',
  'resources.admin.page.title': 'Recurso: {name}',
  'resources.admin.page.back': 'Todos los recursos',
  'resources.admin.page.missing': 'No existe ese recurso.',

  'resources.admin.kind.choose': 'Elige un tipo',
  'resources.admin.kind.lesson': 'Lección',
  'resources.admin.kind.song': 'Canción',
  'resources.admin.kind.planning': 'Documento de planificación',
  'resources.admin.kind.game': 'Juego',
  'resources.admin.kind.support_letter': 'Carta de apoyo',

  'resources.admin.section.publication': 'Publicación',
  'resources.admin.section.texts': 'Tipo, título y descripción',
  'resources.admin.section.delete': 'Eliminar este recurso',
  'resources.admin.publication.published': 'Publicado el {time}.',
  'resources.admin.publication.unpublished': 'Sin publicar: solo lo ve el equipo.',
  'resources.admin.publication.needsItem': 'Añade abajo un PDF o un enlace y luego publícalo.',
  'resources.admin.publication.needsSeason':
    'Todas sus temporadas son borradores. Se puede publicar cuando se anuncie una de ellas, con otra temporada ya anunciada o sin ninguna temporada.',

  'resources.admin.field.kind': 'Tipo',
  'resources.admin.field.title': 'Título',
  'resources.admin.field.description': 'Descripción',
  'resources.admin.field.seasons': 'Temporadas',
  'resources.admin.field.items': 'Archivos PDF y enlaces',
  'resources.admin.field.url': 'Dirección del enlace',
  'resources.admin.field.file': 'Archivo PDF',
  'resources.admin.field.locale': 'Idioma',
  'resources.admin.field.form': 'Formulario',

  'resources.admin.hint.kind': 'Un recurso que pasa a otro tipo queda el último en él.',
  'resources.admin.hint.title':
    'Como máximo {max} caracteres en cada idioma. El título en inglés es necesario.',
  'resources.admin.hint.description':
    'Opcional, como máximo {max} caracteres en cada idioma. Si escribes una descripción, es necesaria en inglés.',
  'resources.admin.seasons.legend': 'Las temporadas a las que pertenece este recurso',
  'resources.admin.seasons.empty': 'Todavía no hay temporadas.',
  'resources.admin.hint.seasons':
    'La página pública muestra el recurso en cada una de ellas. Sin ninguna temporada, aparece solo en la lista de todas las temporadas.',
  'resources.admin.hint.items':
    'Un elemento por idioma: un PDF o un enlace. Un recurso necesita al menos uno para publicarse.',
  'resources.admin.hint.url':
    'Una dirección que empiece por https://, o una ruta del sitio público que empiece por /.',
  'resources.admin.hint.file': 'Un PDF de 20 MB como máximo.',
  'resources.admin.hint.replacePdf':
    'Un PDF de 20 MB como máximo. Sustituye al PDF de arriba, que se elimina.',
  'resources.admin.hint.replaceLink': 'Un PDF de 20 MB como máximo. Sustituye al enlace de arriba.',
  'resources.admin.hint.unpublish':
    'Al retirarlo, el recurso y sus PDF dejan de estar en el sitio público. Se puede volver a publicar.',
  'resources.admin.hint.delete':
    'El recurso, sus textos y sus PDF se eliminan para siempre. Antes se te pregunta una vez más.',
  'resources.admin.item.none': 'Todavía no hay PDF ni enlace.',
  'resources.admin.item.last':
    'El único elemento de un recurso publicado se queda. Para quitarlo, primero retira el recurso o añade otro idioma.',

  'resources.admin.confirm.removePdf':
    '¿Quitar este PDF ({language})? El archivo se elimina para siempre.',
  'resources.admin.confirm.delete':
    '¿Eliminar «{name}»? Sus textos, enlaces y PDF se eliminan para siempre.',
  'resources.admin.confirm.keepPdf': 'Mantener el PDF',
  'resources.admin.confirm.keepResource': 'Mantener el recurso',

  'resources.admin.button.new': 'Nuevo recurso',
  'resources.admin.button.create': 'Crear recurso',
  'resources.admin.button.filter': 'Aplicar filtros',
  'resources.admin.button.up': 'Mover arriba',
  'resources.admin.button.down': 'Mover abajo',
  'resources.admin.button.save': 'Guardar textos',
  'resources.admin.button.seasons': 'Guardar temporadas',
  'resources.admin.button.link': 'Guardar enlace',
  'resources.admin.button.upload': 'Subir PDF',
  'resources.admin.button.removePdf': 'Quitar PDF',
  'resources.admin.button.removeLink': 'Quitar enlace',
  'resources.admin.button.publish': 'Publicar',
  'resources.admin.button.unpublish': 'Retirar',
  'resources.admin.button.delete': 'Eliminar recurso',

  'resources.admin.done.create': 'Se ha creado el recurso.',
  'resources.admin.done.move': 'Se ha movido el recurso.',
  'resources.admin.done.save': 'Se han guardado el tipo, el título y la descripción.',
  'resources.admin.done.seasons': 'Se han guardado las temporadas.',
  'resources.admin.done.link.set': 'Se ha guardado el enlace.',
  'resources.admin.done.upload': 'Se ha subido el PDF.',
  'resources.admin.done.item.remove': 'Se ha quitado el elemento.',
  'resources.admin.done.publish': 'Se ha publicado el recurso.',
  'resources.admin.done.unpublish': 'Se ha retirado el recurso del sitio público.',
  'resources.admin.done.delete': 'Se ha eliminado el recurso.',

  'resources.admin.error.type': 'Ese archivo no es un PDF. Elige otro archivo.',
  'resources.admin.error.stale':
    'Otra persona ha cambiado este recurso desde que lo abriste, así que no se ha guardado el PDF. Vuelve a subirlo en el recurso tal como está ahora.',
  'resources.admin.error.not_found':
    'No existe ese recurso o ese idioma, así que no se ha guardado el PDF.',
  'resources.admin.error.failed': 'No se ha podido almacenar el PDF. Vuelve a intentarlo.',

  'resources.admin.refused.invalid': 'No se ha cambiado nada. Campos que revisar:',
  'resources.admin.refused.stale':
    'Otra persona ha cambiado este recurso mientras tanto. Aquí lo tienes tal como está ahora: vuelve a hacer tu cambio.',
  'resources.admin.refused.not_ready':
    'Un PDF de este recurso no está listo, así que no se ha cambiado nada. Vuelve a intentarlo dentro de un momento o vuelve a subir el PDF.',
  'resources.admin.refused.not_visible':
    'No se ha cambiado nada: un recurso publicado necesita una temporada ya anunciada, o no tener ninguna. Cambia sus temporadas o espera a que se anuncie una.',
  'resources.admin.refused.published':
    'Un recurso publicado no se elimina. Retíralo primero y elimínalo después.',
  'resources.admin.refused.not_found':
    'No existe ese recurso o ese elemento. No se ha cambiado nada.',
  'resources.admin.refused.not_allowed': 'No puedes hacer este cambio.',
  'resources.admin.refused.form':
    'No se ha podido leer el formulario. No se ha cambiado nada. Vuelve a intentarlo.',

  'resources.admin.fault.blank': 'Rellena este campo.',
  'resources.admin.fault.too_long': 'Es demasiado largo.',
  'resources.admin.fault.format': 'No tiene la forma esperada.',
  'resources.admin.fault.unknown': 'Elige uno de los tipos de la lista.',
  'resources.admin.fault.too_many': 'Un recurso pertenece a 20 temporadas como máximo.',
  'resources.admin.fault.repeated': 'Hay una temporada repetida.',
  'resources.admin.fault.markup':
    'Quita los signos < y >: no se acepta un texto que parezca código de marcado.',
  'resources.admin.fault.control_character': 'Quita el carácter que no se puede guardar aquí.',
  'resources.admin.fault.link':
    'Usa una dirección que empiece por https://, o una ruta del sitio público que empiece por /.',
  'resources.admin.fault.pdf': 'Quita el PDF de este idioma antes de guardar un enlace en él.',
  'resources.admin.fault.items':
    'Un recurso necesita al menos un PDF o un enlace para publicarse. Añade uno primero.',
  // docs/slices/P1-09.md, part 2: the inbox.
  'inbox.language.en': 'Inglés',
  'inbox.language.ro': 'Rumano',
  'inbox.language.es': 'Español',
  'inbox.marker.missing': 'Falta: {language}',
  'inbox.fault.invalid': 'Revisa este campo.',
  'inbox.title': 'Bandeja de entrada',
  'inbox.intro':
    'Mensajes del formulario de contacto y propuestas de lugares para una misión, los más recientes primero.',
  'inbox.toRoutes': 'Quién recibe los mensajes',
  'inbox.back': 'Volver a la bandeja de entrada',
  'inbox.person.former': 'Antiguo miembro del equipo',
  'inbox.person.nobody': 'Nadie',
  'inbox.kind.message': 'Mensaje',
  'inbox.kind.location': 'Propuesta de lugar',
  'inbox.status.new': 'Nuevo',
  'inbox.status.open': 'Abierto',
  'inbox.status.closed': 'Cerrado',
  'inbox.status.spam': 'Spam',
  'inbox.filter.title': 'Filtros',
  'inbox.filter.status': 'Estado',
  'inbox.filter.kind': 'Tipo',
  'inbox.filter.assignee': 'Asignado a',
  'inbox.filter.any': 'Cualquiera',
  'inbox.filter.anyone': 'Cualquiera o nadie',
  'inbox.filter.me': 'Mí',
  'inbox.filter.spam': 'Mostrar solo los mensajes marcados como spam',
  'inbox.filter.clear': 'Mostrar todos los mensajes',
  'inbox.button.filter': 'Aplicar filtros',
  'inbox.list.caption': 'Mensajes del {from} al {to} de {total}',
  'inbox.list.sender': 'De',
  'inbox.list.message': 'Extracto',
  'inbox.list.addressed': 'Destinatario',
  'inbox.list.status': 'Estado',
  'inbox.list.assignee': 'Asignado a',
  'inbox.list.replies': 'Respuestas',
  'inbox.list.received': 'Recibido',
  'inbox.list.pages': 'Páginas de la bandeja de entrada',
  'inbox.list.next': 'Mensajes más antiguos',
  'inbox.list.previous': 'Mensajes más recientes',
  'inbox.empty.title': 'La bandeja de entrada aún está vacía',
  'inbox.empty.text':
    'Aquí llega lo que envía quien visita el sitio con el formulario de contacto o con el formulario para proponer un lugar.',
  'inbox.empty.filteredTitle': 'Sin resultados',
  'inbox.empty.filteredText':
    'Ningún mensaje coincide con estos filtros, o esta página de la lista está vacía.',
  // The page of one message.
  'inbox.message.title': 'Mensaje de {name}',
  'inbox.message.titleLocation': 'Propuesta de {name}',
  'inbox.message.assigned': 'Asignado a {name}.',
  'inbox.message.assignedFormer': 'Asignado a un antiguo miembro del equipo.',
  'inbox.message.unassigned': 'Sin asignar.',
  'inbox.message.sent': 'Lo que se envió',
  'inbox.message.name': 'Nombre',
  'inbox.message.email': 'Correo electrónico',
  'inbox.message.phone': 'Número de teléfono',
  'inbox.message.kind': 'Tipo',
  'inbox.message.route': 'Enviado a',
  'inbox.message.language': 'Idioma',
  'inbox.message.received': 'Recibido',
  'inbox.message.updated': 'Último cambio',
  'inbox.message.spam': 'Marcado como spam',
  'inbox.message.spamBy': '{name}, {time}',
  'inbox.message.text': 'Texto',
  'inbox.thread.title': 'Respuestas',
  'inbox.thread.empty': 'Nadie ha respondido todavía.',
  'inbox.reply.title': 'Responder',
  'inbox.reply.to': 'La respuesta se envía por correo electrónico a {email}. Idioma: {language}.',
  'inbox.reply.body': 'Tu respuesta',
  'inbox.reply.hint':
    'Deja una línea en blanco entre párrafos: 8 párrafos como máximo, de 1000 caracteres como máximo cada uno.',
  'inbox.reply.closed': 'Este mensaje está cerrado. Reábrelo para responder.',
  'inbox.reply.spam':
    'Este mensaje está marcado como spam. Quita la marca y reabre el mensaje para responder.',
  'inbox.reply.unsent': 'Tu respuesta, sin enviar',
  'inbox.reply.unsentHint': 'Copia el texto si aún lo necesitas: esta página no lo guarda.',
  'inbox.handle.title': 'Gestionar el mensaje',
  'inbox.handle.status': 'Estado',
  'inbox.handle.assignee': 'Asignado a',
  'inbox.handle.assigneeHint': 'En la lista solo están quienes ya pueden leer este mensaje.',
  'inbox.handle.spam': 'Spam',
  'inbox.handle.spamHint': 'Marcar un mensaje como spam lo cierra y lo saca de la lista.',
  'inbox.handle.notSpamHint': 'Sin la marca, el mensaje vuelve a la lista, todavía cerrado.',
  'inbox.handle.spamFirst': 'Quita la marca de spam antes de reabrir el mensaje.',
  'inbox.button.open': 'Pasar a abierto',
  'inbox.button.close': 'Cerrar mensaje',
  'inbox.button.reopen': 'Reabrir mensaje',
  'inbox.button.assign': 'Asignar mensaje',
  'inbox.button.spam': 'Marcar como spam',
  'inbox.button.notSpam': 'No es spam',
  'inbox.button.reply': 'Enviar respuesta',
  'inbox.notFound.title': 'No existe ese mensaje',
  'inbox.notFound.text': 'En esta dirección no hay ningún mensaje que puedas leer.',
  'inbox.done.status': 'Se ha cambiado el estado.',
  'inbox.done.assign': 'Se ha guardado la asignación.',
  'inbox.done.spam': 'Se ha cambiado la marca de spam.',
  'inbox.done.reply': 'La respuesta va de camino por correo electrónico.',
  // The routes of the contact form.
  'inbox.routes.title': 'Quién recibe los mensajes',
  'inbox.routes.intro':
    'Las opciones del formulario de contacto, cada una con la persona o el rol al que se dirigen sus mensajes.',
  'inbox.routes.later':
    'Un cambio cuenta para los mensajes que llegan después. No mueve ningún mensaje ya enviado.',
  'inbox.routes.builtIn': 'De la plataforma',
  'inbox.routes.builtInHint':
    'Este destino forma parte de la plataforma y se queda. Con la etiqueta vacía, el sitio muestra sus propias palabras.',
  'inbox.routes.key': 'Clave',
  'inbox.routes.keyHint':
    'Letras minúsculas, cifras y guiones bajos, empezando por una letra. Queda fija una vez guardada.',
  'inbox.routes.label': 'Etiqueta',
  'inbox.routes.addressee': 'Destinatario',
  'inbox.routes.choose': 'Elige una persona o un rol',
  'inbox.routes.people': 'Personas',
  'inbox.routes.roles': 'Roles',
  'inbox.routes.lapsed': '{name} ya no puede recibir mensajes. Elige otro destinatario.',
  'inbox.routes.lapsedFormer':
    'Un antiguo miembro del equipo ya no puede recibir mensajes. Elige otro destinatario.',
  'inbox.routes.listed': 'Aparece en el formulario de contacto',
  'inbox.routes.alwaysListed': 'Aparece siempre: un formulario con una sola opción envía aquí.',
  'inbox.routes.neverListed':
    'No aparece nunca en el formulario de contacto: aquí llega cada propuesta de lugar.',
  'inbox.routes.position': 'Posición',
  'inbox.routes.positionHint': 'Un número entero de 0 a 99. El menor va primero.',
  'inbox.routes.add': 'Añadir un destino',
  'inbox.routes.confirm': '¿Quitar el destino {name}?',
  'inbox.routes.keep': 'Mantener el destino',
  'inbox.button.addRoute': 'Añadir destino',
  'inbox.button.saveRoute': 'Guardar destino',
  'inbox.button.removeRoute': 'Quitar destino',
  'inbox.done.add': 'Se ha añadido el destino.',
  'inbox.done.save': 'Se ha guardado el destino.',
  'inbox.done.remove': 'Se ha quitado el destino.',
  // A refused action, and the fault beside a field.
  'inbox.refused.invalid': 'Hay campos que revisar.',
  'inbox.refused.form': 'No se ha podido leer el formulario. Vuelve a intentarlo.',
  'inbox.refused.transition': 'El mensaje no puede pasar a ese estado desde el que tiene.',
  'inbox.refused.spam':
    'Este mensaje está marcado como spam. Primero quita la marca y reabre el mensaje.',
  'inbox.refused.closed': 'Este mensaje está cerrado. Reábrelo primero.',
  'inbox.refused.stale':
    'El mensaje ha cambiado desde que lo abriste, así que no se ha guardado nada. Aquí lo tienes tal como está ahora.',
  'inbox.refused.replyStale':
    'Las respuestas o el estado han cambiado desde que abriste este mensaje, así que no se ha enviado tu respuesta. Tu texto sigue aquí: lee lo nuevo y luego decide.',
  'inbox.refused.unsent':
    'No se ha podido enviar la respuesta y no se ha guardado nada. Tu texto sigue aquí. Vuelve a intentarlo más tarde.',
  'inbox.refused.unsure':
    'Algo ha fallado al enviar la respuesta y, mientras tanto, el mensaje ha cambiado. Si tu respuesta aparece entre las respuestas de abajo, ya se ha enviado: no la envíes otra vez.',
  'inbox.refused.routeStale':
    'El destino ha cambiado desde que lo abriste, así que no se ha guardado nada. Aquí lo tienes tal como está ahora.',
  'inbox.refused.routeInUse':
    'Se han enviado mensajes a este destino, así que se queda. Puedes hacer que deje de aparecer en el formulario de contacto.',
  'inbox.refused.routeBuiltIn': 'Un destino de la plataforma no se quita.',
  'inbox.refused.routeNotFound': 'No existe ese destino.',
  'inbox.refused.notAllowed': 'No puedes cambiar los destinos.',
  'inbox.fault.body':
    'Escribe de 1 a 8 párrafos de 1000 caracteres como máximo cada uno, con una línea en blanco entre ellos y sin caracteres especiales ni invisibles.',
  'inbox.fault.assignee': 'Elige a alguien que pueda leer este mensaje, o a nadie.',
  'inbox.fault.key':
    'Usa como máximo 40 letras minúsculas, cifras y guiones bajos, empezando por una letra.',
  'inbox.fault.exists': 'Otro destino ya tiene esta clave.',
  'inbox.fault.label':
    'Escribe la etiqueta en inglés: una sola línea de 60 caracteres como máximo, sin los signos < y >.',
  'inbox.fault.translation':
    'Deja la etiqueta en una sola línea de 60 caracteres como máximo, sin los signos < y >.',
  'inbox.fault.addressee': 'Elige una persona o un rol que pueda leer la bandeja de entrada.',
  'inbox.fault.listed': 'Este destino no aparece nunca en el formulario de contacto.',
  'inbox.fault.unlisted': 'Este destino aparece siempre en el formulario de contacto.',
  'inbox.fault.position': 'Escribe un número entero de 0 a 99.',
  // docs/slices/P1-11.md, part 2: the builder of a season's questions.
  'questions.language.en': 'Inglés',
  'questions.language.ro': 'Rumano',
  'questions.language.es': 'Español',
  'questions.marker.missing': 'Falta: {language}',
  'questions.fault.invalid': 'Revisa este campo.',

  'questions.type.short_text': 'Texto corto',
  'questions.type.long_text': 'Texto largo',
  'questions.type.single_choice': 'Selección única',
  'questions.type.multiple_choice': 'Selección múltiple',
  'questions.type.number': 'Número',
  'questions.type.date': 'Fecha',
  'questions.type.yes_no': 'Sí o no',
  'questions.type.rating': 'Escala de valoración',
  'questions.type.file': 'Archivo',

  'questions.page.link': 'Preguntas del formulario',
  'questions.page.title': 'Preguntas del formulario: {name}',
  'questions.page.back': 'Volver a la temporada',

  'questions.open.first': 'Aún no hay preguntas',
  'questions.open.firstText':
    'La solicitud tiene sus propias preguntas fijas. Añade aquí lo que solo pregunta esta temporada: las preguntas se guardan en un borrador hasta que lo publiques.',
  'questions.open.title': 'La versión {number} está publicada',
  'questions.open.text':
    'Quienes presentan una solicitud responden a esta versión. Para cambiar las preguntas, abre un borrador: empieza con las mismas preguntas y pasa a ser una versión nueva cuando lo publicas.',
  'questions.open.read': 'Leer la versión {number} (preguntas: {count})',

  'questions.draft.title': 'Borrador de la versión {number}',
  'questions.draft.saved':
    'Guardado el {time}. Quienes presentan una solicitud no ven los borradores.',
  'questions.draft.unchanged': 'Las preguntas son las mismas que en la versión {number}.',
  'questions.draft.unchangedFirst':
    'El borrador no tiene preguntas. Publicado así, indica que esta temporada no pregunta nada más.',
  'questions.draft.missing': 'Traducciones que faltan: rumano {ro}, español {es}.',
  'questions.draft.noneMissing': 'No falta ninguna traducción.',
  'questions.draft.previews': 'Vistas previas del borrador',
  'questions.draft.preview': 'Vista previa: {language}',
  'questions.draft.questions': 'Preguntas',
  'questions.draft.empty': 'No hay preguntas en el borrador. Añade la primera.',

  'questions.card.heading': 'Pregunta {place}: {type}',

  'questions.add.title': 'Añadir una pregunta',
  'questions.add.full': 'El formulario tiene {max} preguntas, el máximo que admite.',
  'questions.add.type': 'Tipo: {type}.',
  'questions.add.other': 'Elegir otro tipo',
  'questions.add.next':
    'Una vez añadida la pregunta, defines en su tarjeta la indicación, si la respuesta es obligatoria y lo demás.',

  'questions.field.type': 'Tipo de pregunta',
  'questions.field.label': 'Pregunta',
  'questions.field.hint': 'Indicación',
  'questions.field.required': 'La respuesta es obligatoria',
  'questions.field.class': 'Respuesta sensible',
  'questions.field.options': 'Opciones',
  'questions.field.maxLength': 'Longitud máxima de la respuesta, en caracteres',
  'questions.field.minSelected': 'Número mínimo de opciones que elegir',
  'questions.field.maxSelected': 'Número máximo de opciones que elegir',
  'questions.field.min': 'Número mínimo',
  'questions.field.max': 'Número máximo',
  'questions.field.min.date': 'Fecha más temprana',
  'questions.field.max.date': 'Fecha más tardía',
  'questions.field.integer': 'Solo números enteros',
  'questions.field.scale': 'Niveles de la escala de valoración',
  'questions.field.kinds': 'Archivos que se pueden adjuntar',
  'questions.field.kinds.image': 'Una imagen',
  'questions.field.kinds.pdf': 'Un PDF',

  'questions.option.heading': 'Opción {number}',
  'questions.option.new': 'Opción {number} (nueva)',
  'questions.option.place': 'Posición de la opción {number}',
  'questions.option.remove': 'Quitar la opción {number} al guardar la pregunta',

  'questions.hint.hint':
    'Una línea debajo de la pregunta que ayuda a responderla. Se puede dejar vacía.',
  'questions.hint.class':
    'Para la salud, la fe, la familia y otros asuntos privados. La respuesta se guarda aparte de las demás, para las pocas personas que pueden leerla.',
  'questions.hint.options':
    'De {min} a {max} opciones, cada una de {length} caracteres como máximo en cada idioma. Las que dejes vacías no se añaden.',
  'questions.hint.place': 'Para mover una opción, cambia su posición y guarda la pregunta.',
  'questions.hint.maxLength': 'Un número entero de 1 a {max}.',
  'questions.hint.selected': 'Deja el campo vacío si no quieres un límite.',
  'questions.hint.bound': 'Deja el campo vacío si no quieres un límite.',

  'questions.setting.maxLength': 'Longitud máxima de la respuesta, en caracteres: {max}',
  'questions.setting.minSelected': 'Número mínimo de opciones que elegir: {min}',
  'questions.setting.maxSelected': 'Número máximo de opciones que elegir: {max}',
  'questions.setting.integer': 'Solo números enteros',
  'questions.setting.decimal': 'Se admiten decimales',
  'questions.setting.min': 'Número mínimo: {min}',
  'questions.setting.max': 'Número máximo: {max}',
  'questions.setting.min.date': 'Fecha más temprana: {min}',
  'questions.setting.max.date': 'Fecha más tardía: {max}',
  'questions.setting.scale': 'De 1 a {scale}',

  'questions.fact.required': 'Respuesta obligatoria',
  'questions.fact.optional': 'Respuesta opcional',
  'questions.fact.settings': 'Ajustes',

  'questions.versions.title': 'Versiones',
  'questions.versions.none': 'Aún no se ha publicado ninguna versión.',
  'questions.versions.number': 'Versión {number}',
  'questions.versions.draft': 'Borrador',
  'questions.versions.current': 'Actual',
  'questions.versions.published': 'Publicada el {time}',
  'questions.versions.preview': 'Vista previa de la versión {number}',

  'questions.version.title': 'Versión {number} de las preguntas: {name}',
  'questions.version.draftSaved': 'Versión {number}, un borrador guardado el {time}.',
  'questions.version.publishedAt': 'Versión {number}, publicada el {time}.',
  'questions.version.previews': 'Vistas previas de esta versión',
  'questions.version.empty': 'Esta versión no tiene preguntas.',
  'questions.version.back': 'Todas las preguntas y versiones',
  'questions.version.notFound': 'No existe esa versión de las preguntas.',

  'questions.preview.title': 'Vista previa de las preguntas: {name}',
  'questions.preview.tag': 'Vista previa',
  'questions.preview.language':
    'Idioma: {language}. Nada de lo que escribas aquí se envía ni se guarda.',
  'questions.preview.languages': 'Esta vista previa en cada idioma',
  'questions.preview.missing': 'Textos sin traducción, que se muestran en inglés: {count}.',
  'questions.preview.toVersion': 'Leer esta versión',
  'questions.preview.complete':
    'Estas respuestas se podrían enviar: no falta nada y cada respuesta se ajusta a su pregunta.',

  'questions.confirm.publish': '¿Publicar la versión {number}?',
  'questions.confirm.publishText':
    'Las preguntas publicadas no se pueden cambiar. Un cambio posterior crea una versión nueva.',
  'questions.confirm.missing':
    'Faltan estas traducciones. Quienes leen en esos idiomas ven el texto en inglés:',
  'questions.confirm.discard': '¿Descartar el borrador?',
  'questions.confirm.discardText':
    'Sus cambios se pierden. Quienes presentan una solicitud siguen respondiendo a la versión {number}.',
  'questions.confirm.discardFirst': 'Sus preguntas se pierden.',
  'questions.confirm.keep': 'Mantener borrador',

  'questions.button.open-draft': 'Editar preguntas',
  'questions.button.choose': 'Continuar',
  'questions.button.add': 'Añadir pregunta',
  'questions.button.save': 'Guardar pregunta',
  'questions.button.up': 'Mover arriba',
  'questions.button.down': 'Mover abajo',
  'questions.button.remove': 'Quitar pregunta',
  'questions.button.discard': 'Descartar borrador',
  'questions.button.publish': 'Publicar',
  'questions.button.check': 'Revisar respuestas',

  'questions.done.open-draft': 'Se ha abierto el borrador.',
  'questions.done.add': 'Se ha añadido la pregunta.',
  'questions.done.update': 'Se ha guardado la pregunta.',
  'questions.done.move': 'Se ha movido la pregunta.',
  'questions.done.remove': 'Se ha quitado la pregunta.',
  'questions.done.discard': 'Se ha descartado el borrador.',
  'questions.done.publish': 'Se han publicado las preguntas.',

  'questions.refused.invalid': 'Hay campos que revisar.',
  'questions.refused.stale':
    'Otra persona ha cambiado este borrador mientras tanto. Aquí lo tienes tal como está ahora: vuelve a hacer tu cambio.',
  'questions.refused.not_a_draft':
    'Esa versión está publicada, y una versión publicada no cambia. Abre un borrador para cambiar las preguntas.',
  'questions.refused.archived':
    'Esta temporada está archivada, así que sus preguntas se pueden leer, pero no cambiar.',
  'questions.refused.not_found': 'Esa pregunta o ese borrador ya no está aquí.',
  'questions.refused.not_allowed': 'No puedes hacer este cambio.',
  'questions.refused.form': 'No se ha podido leer el formulario. Vuelve a intentarlo.',
  'questions.refused.whole': 'El formulario en su conjunto',

  'questions.fault.blank': 'Rellena este campo.',
  'questions.fault.too_long': 'Es demasiado largo.',
  'questions.fault.markup': 'Pon un espacio después de cada signo < o quítalo.',
  'questions.fault.control_character':
    'Quita el carácter que no se puede guardar aquí, como un tabulador o un carácter invisible.',
  'questions.fault.whole': 'Escribe un número entero, con cifras.',
  'questions.fault.place': 'Escribe un número entero, con cifras. La primera posición es la 1.',
  'questions.fault.selected':
    'Escribe un número entero de 1 a 30, con cifras, o deja el campo vacío si no quieres un límite.',
  'questions.fault.number': 'Escribe un número con cifras, por ejemplo 12 o 2,5.',
  'questions.fault.date': 'Escribe una fecha que exista.',
  'questions.fault.out_of_range': 'El valor está fuera de los límites de este ajuste.',
  'questions.fault.above_max': 'Este límite supera al otro: bájalo o sube el otro.',
  'questions.fault.above_option_count': 'La pregunta no tiene tantas opciones.',
  'questions.fault.not_integer':
    'El número tiene decimales, y la pregunta solo admite números enteros.',
  'questions.fault.option_count': 'Escribe al menos 2 opciones y 30 como máximo.',
  'questions.fault.kinds': 'Elige al menos un tipo de archivo.',
  'questions.fault.question_count': 'El formulario tiene demasiadas preguntas.',
  'questions.fault.too_large':
    'Las preguntas, en conjunto, son demasiado grandes. Acorta un texto o quita una pregunta.',
  'questions.fault.format': 'No tiene la forma esperada.',
  // docs/slices/P1-12.md, part 3: the steps
  'applyPage.title': 'Inscríbete',
  'applyPage.progress': 'Paso {step} de {total}: {name}',
  'applyPage.steps': 'Pasos de la solicitud',
  'applyPage.stepSaved': 'Guardado',
  'applyPage.savedMark': 'Borrador guardado',
  'applyPage.first':
    'Tus respuestas se guardan cada vez que continúas, así que puedes parar y volver desde cualquier dispositivo. Para empezar solo hacen falta tu nombre y tus apellidos; puedes dejar el resto vacío ahora y rellenarlo más tarde.',
  'applyPage.needed':
    'Puedes dejar huecos ahora y rellenarlos más tarde. Para enviar tu solicitud, responde a todo lo que no esté marcado como opcional.',
  'applyPage.editing':
    'Estás cambiando una respuesta de la solicitud que ya has enviado. Todo lo que no esté marcado como opcional tiene que seguir relleno.',
  'applyPage.group.pastor': 'Datos de contacto de tu pastor',
  'applyPage.group.emergency': 'Contacto de emergencia',
  'applyPage.guardian.next':
    'Cuando envíes tu solicitud, le pediremos el consentimiento: por correo electrónico si indicaste su dirección; si no, el equipo se lo pedirá por teléfono o en papel.',
  'applyPage.guardian.sent':
    'Cuando guardes estos datos, le pediremos el consentimiento: por correo electrónico si indicaste su dirección; si no, el equipo se lo pedirá por teléfono o en papel.',
  'applyPage.guardian.again':
    'Guardar datos nuevos no envía ningún correo. Después de guardar, pulsa «{button}» en la página de tu solicitud y la petición irá a la nueva dirección.',
  'applyPage.part':
    'Algunos de estos datos se guardaron el {date}, pero no todos los necesarios. No se vuelven a mostrar: escríbelos todos de nuevo.',
  'applyPage.choose.code': 'Elige un país',
  'applyPage.choose.residence': 'El mismo país que el de mi número de teléfono',
  'applyPage.child.title': 'Niño o niña {number}',
  'applyPage.child.field': '{field} (número {number})',
  'applyPage.child.add': 'Añadir otro niño o niña',
  'applyPage.child.remove': 'Quitar a este niño o niña de la lista al continuar',
  'applyPage.consent.privacy.title': 'Aviso de privacidad',
  'applyPage.consent.privacy': 'Lee el aviso de privacidad',
  'applyPage.consent.conduct.title': 'Normas de participación',
  'applyPage.consent.conduct': 'Lee las normas de participación',
  'applyPage.consent.newsletter': 'Quiero recibir novedades por correo electrónico',
  'applyPage.consent.renewed':
    'Este texto ha cambiado desde que respondiste o ahora está en otro idioma. Léelo y responde de nuevo.',
  'applyPage.consent.unpublished':
    'Este texto aún no está publicado, así que ahora no hay nada que aceptar. Vuelve a este paso cuando lo esté: tu solicitud no se puede enviar antes.',
  'applyPage.summary': 'Hay respuestas que revisar. Todavía no se ha guardado nada.',
  'applyPage.fault.tick': 'Marca esta casilla; la solicitud no se puede enviar sin ella.',
  'applyPage.fault.either': 'Indica un número de teléfono, un correo electrónico o los dos.',
  'applyPage.fault.medical': 'Rellena al menos uno de estos tres campos o responde No arriba.',
  'applyPage.fault.children': 'Añade al menos un niño o una niña, o responde No arriba.',
  'applyPage.fault.phoneCountry': 'Elige el país de este número de teléfono.',
  'applyPage.fault.birthDate':
    'Escribe una fecha de nacimiento a partir de 1900 y no posterior al primer día de la misión.',
  'applyPage.fault.age':
    'Escribe una edad de 0 a 17 años. Quien tenga 18 años o más se inscribe por su cuenta.',
  'applyPage.notice.again':
    'No se ha guardado nada, porque esta página ha estado abierta demasiado tiempo. Lo que has escrito sigue aquí: revísalo y continúa.',
  'applyPage.notice.foreign':
    'No se ha guardado nada, porque este formulario se abrió para otra persona o no se ha podido leer. El paso se muestra tal como está ahora: rellénalo y continúa.',
  'applyPage.notice.fast':
    'Lo has enviado demasiado rápido, así que no se ha guardado nada. Espera un momento y continúa.',
  'applyPage.notice.unreadable':
    'No se ha podido leer lo que has enviado, así que no se ha guardado nada. Rellena este paso de nuevo.',
  'applyPage.notice.limit':
    'Ha habido demasiados intentos en poco tiempo, así que no se ha guardado nada. Lo que has escrito sigue aquí: espera un rato y continúa.',
  'applyPage.notice.stale':
    'Este paso se ha guardado desde otra página u otro dispositivo después de que lo abrieras. Se muestra tal como está ahora, y lo que has escrito aquí no se ha guardado.',
  'applyPage.notice.texts':
    'El texto de un consentimiento ha cambiado desde que abriste este paso, así que no se ha guardado nada. Léelo y responde de nuevo.',
  'applyPage.notice.held':
    'La dirección de correo de tu cuenta ya nos consta como la de otra persona, así que no se ha guardado nada. Escríbenos y lo arreglaremos.',
  'applyPage.notice.failed':
    'Tus respuestas no se han podido guardar ahora. Siguen aquí: vuelve a intentarlo dentro de unos minutos.',
  'applyPage.notice.changed':
    'Algunas preguntas de esta temporada han cambiado desde la última vez que se guardó tu borrador. Revísalas antes de enviar la solicitud.',
  'applyPage.notice.closed':
    'Esta temporada ya no admite inscripciones. Tu borrador ya no se puede enviar y se elimina 90 días después del cierre de las inscripciones.',
  'applyPage.typed': 'Lo que habías escrito',
  'applyPage.contact': 'Escríbenos',
  'applyPage.honeypot': 'Deja este campo vacío',
  // The buttons: 18 characters at most in every language.
  'applyPage.button.next': 'Continuar',
  'applyPage.button.review': 'Revisar respuestas',
  'applyPage.button.back': 'Atrás',
  'applyPage.button.leave': 'Guardar y salir',
  'applyPage.button.save': 'Guardar',
  'applyPage.button.cancel': 'Dejar como está',
  'applyPage.button.resume': 'Continuar',
  'applyPage.saved.title': 'Tu borrador está guardado',
  'applyPage.saved.text': 'Puedes cerrar esta página y volver desde cualquier dispositivo.',
  'applyPage.saved.until':
    'Puedes cerrar esta página y volver desde cualquier dispositivo. La solicitud se puede enviar hasta el {date}.',
  'applyPage.early.title': 'Las inscripciones aún no están abiertas',
  'applyPage.early.on': 'Las inscripciones para {season} se abren el {date}.',
  'applyPage.early.text': 'Las inscripciones para {season} aún no están abiertas.',
  'applyPage.closed.title': 'Las inscripciones están cerradas',
  'applyPage.closed.text': '{season} ya no admite inscripciones.',
  'applyPage.seasons': 'Ver temporadas',
  // docs/slices/P1-12.md, part 3: what was sent, and the refusals
  'applicationPage.title': 'Tu solicitud',
  'applicationPage.own': 'Tus solicitudes',
  'applicationPage.own.empty': 'Todavía no has solicitado participar en ninguna temporada.',
  'applicationPage.own.apply': 'Ver temporadas',
  'applicationPage.unverified.title': 'Confirma primero tu correo electrónico',
  'applicationPage.unverified.text':
    'Para inscribirte, tu cuenta necesita una dirección de correo que hayas confirmado. Cierra la sesión, vuelve a iniciarla y confirma tu dirección cuando se te pida.',
  'applicationPage.seasons.title': 'Elige una temporada',
  'applicationPage.seasons.intro': 'Estas temporadas admiten inscripciones ahora.',
  'applicationPage.seasons.apply': 'Inscríbete',
  'applicationPage.seasons.applyTo': 'Inscríbete: {season}',
  'applicationPage.none.title': 'Ninguna temporada admite inscripciones ahora',
  'applicationPage.none.next': 'Las inscripciones para {season} se abren el {date}.',
  'applicationPage.none.unknown':
    'Todavía no hay fecha para la próxima temporada. Se anunciará en el sitio web público.',
  'applicationPage.site': 'Ir al sitio web',
  'applicationPage.review.intro':
    'Esto es lo que enviarás para participar en {season}. Léelo todo y cambia lo que haga falta.',
  'applicationPage.missing.title': 'Todavía falta algo',
  'applicationPage.missing.text':
    'Abre cada uno de estos pasos y complétalo antes de enviar la solicitud.',
  'applicationPage.answers': 'Tus respuestas',
  'applicationPage.edit': 'Editar',
  'applicationPage.editStep': 'Editar: {step}',
  'applicationPage.given': 'Indicados el {date}. Estos datos no se vuelven a mostrar.',
  'applicationPage.given.part':
    'Indicados el {date}, pero falta algo. Estos datos no se vuelven a mostrar.',
  'applicationPage.pastor': 'Datos de contacto de tu pastor',
  'applicationPage.guardian.contact': 'Datos de contacto de tu padre, madre o tutor',
  'applicationPage.child': 'Niño o niña {number}',
  'applicationPage.child.answer': '{name}, edad: {age}. Camiseta: {size}.',
  'applicationPage.send.title': 'Envía tu solicitud',
  'applicationPage.send.text':
    'Después de enviarla, podrás cambiar tus respuestas hasta que el equipo empiece a revisarlas.',
  'applicationPage.send': 'Enviar solicitud',
  'applicationPage.send.closed':
    'Esta temporada no admite inscripciones ahora, así que este borrador no se puede enviar. Un borrador que no se envía se elimina 90 días después del cierre de las inscripciones.',
  'applicationPage.sentOn': 'Enviada el {date}',
  'applicationPage.closesOn': 'Puedes enviarla hasta el {date}.',
  'applicationPage.continue': 'Continuar',
  'applicationPage.next.draft':
    'Tus respuestas están guardadas, pero la solicitud no se ha enviado.',
  'applicationPage.next.submitted':
    'El equipo leerá tu solicitud. No hay una fecha fijada para la decisión: te escribiremos un correo cuando se tome, y también la verás en esta página.',
  'applicationPage.next.in_review':
    'El equipo está leyendo tu solicitud, y tus respuestas ya no se pueden cambiar. No hay una fecha fijada para la decisión: te escribiremos un correo cuando se tome, y también la verás en esta página.',
  'applicationPage.next.accepted':
    'Tienes una plaza en esta temporada. El equipo te escribirá sobre los próximos pasos.',
  'applicationPage.next.waitlisted':
    'Por ahora no hay plaza para ti. Si queda una libre, el equipo te escribirá.',
  'applicationPage.next.declined':
    'Esta vez el equipo no puede ofrecerte una plaza. Gracias por querer servir.',
  'applicationPage.next.withdrawn':
    'Has retirado esta solicitud y el equipo no la tendrá en cuenta. Si no era lo que querías, o cambias de opinión, escribe al equipo.',
  'applicationPage.done.sent': 'Tu solicitud se ha enviado. Te llegará un correo de confirmación.',
  'applicationPage.done.saved': 'Tus cambios están guardados.',
  'applicationPage.done.savedDraft':
    'Tu borrador está guardado. Puedes volver a él desde cualquier dispositivo.',
  'applicationPage.done.withdrawn': 'Tu solicitud ha sido retirada.',
  'applicationPage.done.asked': 'Un correo nuevo va de camino a tu padre, madre o tutor.',
  'applicationPage.done.noEmail':
    'No se ha enviado ningún correo: los datos de tu padre, madre o tutor no incluyen un correo electrónico. El equipo le pedirá el consentimiento por teléfono o en papel.',
  'applicationPage.guardian.title': 'Consentimiento de tu padre, madre o tutor',
  'applicationPage.guardian.why':
    'Tendrás menos de 18 años cuando empiece la temporada, así que tu solicitud solo puede aceptarse con este consentimiento.',
  'applicationPage.guardian.notAsked':
    'Todavía no hemos pedido el consentimiento a tu padre, madre o tutor. Cuando envíes tu solicitud, se lo pediremos: por correo electrónico si indicaste su dirección; si no, el equipo se lo pedirá por teléfono o en papel.',
  'applicationPage.guardian.details':
    'Los datos de contacto de tu padre, madre o tutor faltan o están incompletos, así que no podemos pedirle su consentimiento.',
  'applicationPage.guardian.noEmail':
    'No se ha enviado ningún correo a tu padre, madre o tutor. Si no indicaste su correo electrónico, el equipo le pedirá el consentimiento por teléfono o en papel.',
  'applicationPage.guardian.waiting':
    'Pedimos el consentimiento el {asked}. El correo a tu padre, madre o tutor está de camino, y su enlace se puede usar hasta el {until}.',
  'applicationPage.guardian.asked':
    'Pedimos el consentimiento por correo el {asked}. Tu padre, madre o tutor puede responder con el enlace de ese correo hasta el {until}.',
  'applicationPage.guardian.undelivered':
    'El correo del {asked} no se ha podido entregar a tu padre, madre o tutor. Puede que la dirección que indicaste esté mal. Si no tiene correo electrónico, el equipo le pedirá el consentimiento por teléfono o en papel.',
  'applicationPage.guardian.unsent':
    'El correo del {asked} a tu padre, madre o tutor no se ha podido enviar.',
  'applicationPage.guardian.expired':
    'Pedimos el consentimiento por correo el {asked}, y el enlace se pudo usar hasta el {until}. No llegó ninguna respuesta.',
  'applicationPage.guardian.given': 'Tu padre, madre o tutor ha dado su consentimiento.',
  'applicationPage.guardian.declined': 'Tu padre, madre o tutor no ha dado su consentimiento.',
  'applicationPage.guardian.ask': 'Pedir de nuevo',
  'applicationPage.guardian.limit':
    'Por ahora no podemos enviar otro correo. Vuelve a intentarlo mañana o escribe al equipo.',
  'applicationPage.guardian.limitAll':
    'Ya no podemos enviar más correos para esta solicitud. Escribe al equipo, que pedirá el consentimiento por teléfono o en papel.',
  'applicationPage.guardian.fill': 'Completar datos',
  'applicationPage.guardian.change': 'Cambiar sus datos',
  'applicationPage.dates.title': 'Fechas de la temporada',
  'applicationPage.dates.close': 'Último día para inscribirse',
  'applicationPage.dates.training': 'Día de formación',
  'applicationPage.dates.mission': 'Misión',
  'applicationPage.dates.evaluation': 'Día de evaluación',
  'applicationPage.dates.event': '{season}: {event}',
  'applicationPage.dates.calendar': 'Añadir a la agenda',
  'applicationPage.sent.title': 'Lo que has enviado',
  'applicationPage.sent.edit':
    'Puedes cambiar tus respuestas hasta que el equipo empiece a revisarlas.',
  'applicationPage.rules': 'Lee las normas de participación',
  'applicationPage.withdraw': 'Retirar solicitud',
  'applicationPage.withdraw.title': 'Retira tu solicitud',
  'applicationPage.withdraw.text':
    'Si ya no puedes participar, avisa al equipo retirando tu solicitud.',
  'applicationPage.withdraw.question': '¿Quieres retirar tu solicitud?',
  'applicationPage.withdraw.warning':
    'No podrás deshacerlo por tu cuenta ni volver a inscribirte en esta temporada. Si cambias de opinión, solo el equipo puede arreglarlo.',
  'applicationPage.withdraw.confirm': 'Sí, retirarla',
  'applicationPage.withdraw.keep': 'No, mantenerla',
  'applicationPage.refused.token':
    'No se ha cambiado nada, porque esta página se abrió para otra persona o no se ha podido leer. Se muestra tal como está ahora: revísala y vuelve a intentarlo.',
  'applicationPage.refused.fast':
    'Has pulsado muy rápido, así que no se ha cambiado nada. Revisa la página y pulsa el botón de nuevo.',
  'applicationPage.refused.old':
    'Esta página llevaba abierta más de un día, así que no se ha cambiado nada. Revísala y vuelve a intentarlo.',
  'applicationPage.refused.limit':
    'Ha habido demasiadas peticiones, así que no se ha cambiado nada. Vuelve a intentarlo más tarde.',
  'applicationPage.refused.asked':
    'No se ha enviado un correo nuevo, porque se ha alcanzado el límite de correos a tu padre, madre o tutor.',
  'applicationPage.refused.incomplete': 'Tu solicitud no se ha enviado porque falta algo.',
  'applicationPage.refused.formChanged':
    'Tu solicitud no se ha enviado porque las preguntas de esta temporada han cambiado. Abre este paso, guárdalo para ver las preguntas nuevas y luego vuelve y envía la solicitud.',
  'applicationPage.refused.closed':
    'Tu solicitud no se ha enviado: esta temporada no puede admitirla ahora. Un borrador que no se envía se elimina 90 días después del cierre de las inscripciones.',
  'applicationPage.refused.stale':
    'Tu solicitud ha cambiado desde que abriste esta página, así que no se ha hecho nada. Se muestra aquí tal como está ahora. Revísala y vuelve a intentarlo.',
  'applicationPage.refused.notEditable':
    'Esto ya no se puede hacer con tu solicitud tal como está ahora.',
  'applicationPage.refused.failed':
    'Algo ha fallado. Revisa lo que muestra ahora esta página antes de volver a intentarlo.',
  'applicationPage.refused.held':
    'La dirección de correo de tu cuenta ya nos consta como la de otra persona, así que no se ha cambiado nada. Escríbenos y lo arreglaremos.',
  'refusedPage.home': 'Página principal',
  'refusedPage.account': 'Tu cuenta',
  'refusedPage.notFound.title': 'No hay nada en esta dirección',
  'refusedPage.notFound.text': 'Revisa la dirección o empieza de nuevo desde la página principal.',
  'refusedPage.forbidden.title': 'No puedes abrir esta página',
  'refusedPage.forbidden.text': 'La cuenta con la que has iniciado sesión no tiene acceso a ella.',
  'refusedPage.forbidden.account':
    'Has iniciado sesión como @{handle}, y esta cuenta no tiene acceso a ella.',
  'refusedPage.forbidden.other':
    'Si tienes otra cuenta, cierra la sesión e iníciala con esa. Si necesitas acceso, pídelo al equipo.',
  'refusedPage.secondFactor.title': 'Esta página necesita un segundo paso de inicio de sesión',
  'refusedPage.secondFactor.text':
    'Tu rol solo la abre cuando inicias sesión con un segundo paso, como un código de una aplicación.',
  'refusedPage.secondFactor.link': 'Configurar el paso',
  'refusedPage.recent.title': 'Vuelve a iniciar sesión para continuar',
  'refusedPage.recent.text':
    'Esta página pide un inicio de sesión reciente con un segundo paso. Después volverás aquí.',
  'refusedPage.recent.link': 'Iniciar sesión',
  'refusedPage.provider.title': 'Tu inicio de sesión no se puede comprobar ahora',
  'refusedPage.provider.text':
    'El servicio de inicio de sesión no responde. Vuelve a intentarlo dentro de unos minutos.',
  // docs/slices/P1-12.md, part 3: the file of a question
  // Which files a question takes, under its label. The sizes are the limits of packages/media.
  'applyFile.kinds.image': 'Una imagen (JPEG, PNG, WebP o AVIF) de 25 MB como máximo.',
  'applyFile.kinds.pdf': 'Un PDF de 20 MB como máximo.',
  'applyFile.kinds.both':
    'Una imagen (JPEG, PNG, WebP o AVIF) de 25 MB como máximo, o un PDF de 20 MB como máximo.',
  'applyFile.saveFirst':
    'El archivo se envía por separado. Pulsa «{button}» para guardar antes tus otras respuestas y vuelve después a este paso para añadir el archivo. Si no, perderás lo que has escrito desde la última vez que guardaste.',
  // The buttons: 18 characters at most in every language.
  'applyFile.button.add': 'Añadir archivo',
  'applyFile.button.replace': 'Sustituir',
  'applyFile.button.remove': 'Quitar',
  // The link to a file whose name held nothing that could be kept.
  'applyFile.unnamed': 'Tu archivo',
  'applyFile.unreadable': 'No se ha podido abrir esta imagen. Añade otra en su lugar.',
  'applyFile.unavailable': 'Tu archivo no se puede mostrar ahora. Vuelve a intentarlo más tarde.',
  // What was done, and why nothing was.
  'applyFile.done.added': 'El archivo se ha añadido a tu solicitud.',
  'applyFile.done.removed': 'El archivo se ha quitado.',
  'applyFile.refused.empty': 'Elige primero un archivo.',
  'applyFile.refused.type':
    'Este tipo de archivo no se acepta aquí. Elige uno de los tipos indicados arriba.',
  'applyFile.refused.size': 'Este archivo es demasiado grande. Elige uno más pequeño.',
  'applyFile.refused.required':
    'Esta pregunta necesita un archivo y tu solicitud ya está enviada. Puedes sustituir el archivo.',
  'applyFile.refused.stale':
    'Tu solicitud ha cambiado desde que abriste esta página, así que el archivo se ha dejado como estaba. Revisa la solicitud tal como está ahora y vuelve a intentarlo.',
  'applyFile.refused.token':
    'No se ha cambiado nada, porque el formulario se abrió para otra persona o no se ha podido leer. Vuelve a intentarlo.',
  'applyFile.refused.fast': 'Lo has enviado demasiado rápido. Vuelve a intentarlo.',
  'applyFile.refused.old': 'Esta página ha estado abierta demasiado tiempo. Vuelve a intentarlo.',
  'applyFile.refused.held':
    'La dirección de correo de tu cuenta ya nos consta como la de otra persona, así que no se ha cambiado nada. Escríbenos y lo arreglaremos.',
  // The page of a post that could not be taken back to the form.
  'applyFile.page.size.title': 'Este archivo es demasiado grande',
  'applyFile.page.size.text':
    'Una imagen puede tener 25 MB como máximo y un PDF, 20 MB como máximo. Vuelve atrás y elige un archivo más pequeño.',
  'applyFile.page.form.title': 'No se ha podido leer el archivo',
  'applyFile.page.form.text': 'Vuelve al formulario y elige el archivo de nuevo.',
  'applyFile.page.limit.title': 'Demasiados archivos en poco tiempo',
  'applyFile.page.limit.text': 'Espera unos minutos, vuelve atrás e inténtalo de nuevo.',
  'applyFile.page.unavailable.title': 'Los archivos no están disponibles ahora',
  'applyFile.page.unavailable.text':
    'El problema es nuestro. Vuelve a intentarlo dentro de unos minutos.',
  'applyFile.page.back': 'Ir al formulario',
};
