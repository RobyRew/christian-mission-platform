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
  'resources.public.allSeasons': 'Todas',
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
    'El país de tu número de teléfono, que da su prefijo internacional.',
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
    'El país del número de teléfono de tu pastor, que da su prefijo internacional. Se guarda cifrado.',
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
    'La misión trabaja con niños, así que el equipo necesita saber qué has hecho antes.',
  'apply.field.earlierTrips.label': 'Viajes misioneros anteriores',
  'apply.field.earlierTrips.purpose':
    'Ayuda al equipo a colocarte donde tu experiencia sea más útil.',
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
    'Para que el equipo pueda cuidarte durante la misión. Estas respuestas se guardan cifradas.',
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
    'El país del número de teléfono del contacto de emergencia, que da su prefijo internacional.',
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
    'El país del número de teléfono de tu padre, madre o tutor, que da su prefijo internacional. Se guarda cifrado.',
  'apply.field.guardian.phone.label': 'Teléfono del padre, la madre o el tutor',
  'apply.field.guardian.phone.purpose':
    'El equipo puede registrar su consentimiento por teléfono. Indica un número de teléfono, un correo electrónico o los dos. Se guardan cifrados.',
  'apply.field.guardian.email.label': 'Correo electrónico del padre, la madre o el tutor',
  'apply.field.guardian.email.purpose':
    'Le enviamos a esta dirección un enlace para que pueda dar su consentimiento. La dirección se guarda cifrada.',
  'apply.field.guardian.locale.label': 'Su idioma',
  'apply.field.guardian.locale.purpose': 'El idioma del correo que le enviamos. Se guarda cifrado.',
  'apply.field.hasDependents.label': '¿Viajan niños contigo?',
  'apply.field.hasDependents.purpose':
    'Los niños que viajan contigo cuentan en las cifras y los pedidos del equipo.',
  'apply.field.dependent.name.label': 'Nombre del niño o la niña',
  'apply.field.dependent.name.purpose': 'Para que el equipo sepa quién viaja contigo.',
  'apply.field.dependent.age.label': 'Edad del niño o la niña',
  'apply.field.dependent.age.purpose':
    'Su edad el primer día de la misión, para que el equipo pueda planificar lo que necesita.',
  'apply.field.dependent.tshirtSize.label': 'Talla de camiseta del niño o la niña',
  'apply.field.dependent.tshirtSize.purpose':
    'Los niños que viajan contigo también cuentan en el pedido de camisetas.',
  'apply.field.consents.privacy.label': 'He leído el aviso de privacidad',
  'apply.field.consents.privacy.purpose':
    'Explica qué se hace con tus datos; tu solicitud solo se puede enviar después de leerlo.',
  'apply.field.consents.conduct.label': 'He leído el código de conducta y lo cumpliré',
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
};
