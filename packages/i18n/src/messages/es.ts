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
  'nav.rules': 'Normas y preparación',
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
  'home.prepare.calendar': 'Días de formación, salidas y todas las fechas clave.',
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
  'email.role.waiting.subject': 'Un rol espera tu segundo paso de acceso',
  'email.role.waiting.preheader': 'Añade un segundo paso de acceso para empezar a usarlo.',
  'email.role.waiting.heading': 'Tu nuevo rol te espera',
  'email.role.waiting.p1': 'Hola, {givenName}: se te ha asignado el rol {role} para {scope}.',
  'email.role.waiting.p2':
    'El rol se activa cuando tu cuenta tenga un segundo paso de acceso, como una llave de acceso o una aplicación de autenticación. Hasta entonces no da ningún acceso.',
  'email.role.waiting.action': 'Configurar acceso',
  'email.role.active.subject': 'Tu rol ya está activo',
  'email.role.active.preheader': 'Puedes empezar a usarlo hoy.',
  'email.role.active.heading': 'Tu rol está activo',
  'email.role.active.p1': 'Hola, {givenName}: tu rol {role} para {scope} ya está activo.',
  'email.role.active.p2': 'Podrás usarlo la próxima vez que inicies sesión.',
  'email.role.active.action': 'Iniciar sesión',
  'email.role.activated.subject': 'Un rol que asignaste ya está activo',
  'email.role.activated.preheader': 'La persona ha añadido un segundo paso de acceso.',
  'email.role.activated.heading': 'Un rol que asignaste está activo',
  'email.role.activated.p1':
    'Hola, {givenName}: {personName} ha añadido un segundo paso de acceso, así que el rol {role} para {scope} que asignaste ya está activo.',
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

  // The public resources (docs/slices/P1-08.md, part 1).
  'resources.public.heading': 'Recursos',
  'resources.public.seasons': 'Temporadas',
  'resources.public.allSeasons': 'Todas las temporadas',
  'resources.public.pastSeasons': 'Temporadas anteriores',
  'resources.public.kinds': 'Tipo',
  'resources.public.allKinds': 'Todos los tipos',
  'resources.public.kind.lesson': 'Lecciones',
  'resources.public.kind.song': 'Canciones',
  'resources.public.kind.planning': 'Planificación',
  'resources.public.kind.game': 'Juegos',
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
  'contact.thanks.again': 'Escribir otro mensaje',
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
  'proposal.thanks.again': 'Proponer otro lugar',
};
