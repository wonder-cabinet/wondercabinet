import type {StructureBuilder} from 'sanity/structure'

const EVENT_TYPES = [
  {value: 'Film',        label: 'Film Screenings'},
  {value: 'Performance', label: 'Performances'},
  {value: 'Workshop',    label: 'Workshops'},
  {value: 'Class',       label: 'Classes'},
  {value: 'Radio',       label: 'Radio'},
  {value: 'Reading',     label: 'Readings'},
  {value: 'Opening',     label: 'Openings'},
  {value: 'Dinner',      label: 'Dinners'},
  {value: 'Open Studio', label: 'Open Studios'},
  {value: 'Exhibition',  label: 'Exhibitions'},
]

export const structure = (S: StructureBuilder) =>
  S.list()
    .title('Wonder Cabinet')
    .items([
      // ── EVENTS ──────────────────────────────────────
      S.listItem()
        .title('Events')
        .child(
          S.list()
            .title('Events')
            .items([
              S.listItem()
                .title('All Events')
                .child(
                  S.documentList()
                    .title('All Events')
                    .filter('_type == "event"')
                    .defaultOrdering([{field: 'startDateTime', direction: 'desc'}])
                ),
              S.listItem()
                .title('Calendar sync')
                .child(S.document().schemaType('calendarSyncState').documentId('calendarSyncState')),
              S.divider(),
              ...EVENT_TYPES.map(({value, label}) =>
                S.listItem()
                  .title(label)
                  .child(
                    S.documentList()
                      .title(label)
                      .filter('_type == "event" && eventType == $type')
                      .params({type: value})
                      .defaultOrdering([{field: 'startDateTime', direction: 'desc'}])
                  )
              ),
            ])
        ),

      S.divider(),

      // ── OTHER CONTENT ────────────────────────────────
      S.listItem()
        .title('Reservation pages')
        .schemaType('reservationPage')
        .child(S.documentList().title('Reservation pages').filter('_type == "reservationPage"')),

      S.listItem()
        .title('Projects')
        .schemaType('project')
        .child(
          S.documentList()
            .title('Projects')
            .filter('_type == "project"')
            .defaultOrdering([{field: 'year', direction: 'desc'}])
        ),

      S.listItem()
        .title('Artists')
        .schemaType('artist')
        .child(
          S.documentList()
            .title('Artists')
            .filter('_type == "artist"')
        ),

      S.listItem()
        .title('Residencies')
        .schemaType('residency')
        .child(
          S.documentList()
            .title('Residencies')
            .filter('_type == "residency"')
            .defaultOrdering([{field: 'year', direction: 'desc'}])
        ),

      S.listItem()
        .title('Artworks')
        .schemaType('artwork')
        .child(
          S.documentList()
            .title('Artworks')
            .filter('_type == "artwork"')
            .defaultOrdering([{field: 'year', direction: 'desc'}])
        ),

      S.listItem()
        .title('Locations')
        .schemaType('location')
        .child(
          S.documentList()
            .title('Locations')
            .filter('_type == "location"')
        ),

      S.listItem()
        .title('Season Programs')
        .schemaType('seasonProgram')
        .child(
          S.documentList()
            .title('Season Programs')
            .filter('_type == "seasonProgram"')
            .defaultOrdering([{field: 'startDate', direction: 'desc'}])
        ),

      S.listItem()
        .title('Weekly Issues')
        .schemaType('weeklyIssue')
        .child(
          S.documentList()
            .title('Weekly Issues')
            .filter('_type == "weeklyIssue"')
            .defaultOrdering([{field: 'weekStart', direction: 'desc'}])
        ),

      S.listItem()
        .title('Social Posts')
        .schemaType('socialPost')
        .child(
          S.documentList()
            .title('Social Posts')
            .filter('_type == "socialPost"')
            .defaultOrdering([{field: 'generatedAt', direction: 'desc'}])
        ),

      S.listItem()
        .title('Stream Channels')
        .schemaType('streamChannel')
        .child(
          S.documentList()
            .title('Stream Channels')
            .filter('_type == "streamChannel"')
            .defaultOrdering([{field: 'name', direction: 'asc'}])
        ),

      S.divider(),

      // ── THE BAR ──────────────────────────────────────
      S.listItem()
        .title('The Bar')
        .child(
          S.list()
            .title('The Bar')
            .items([
              S.listItem()
                .title('Settings')
                .child(
                  S.document()
                    .schemaType('barSettings')
                    .documentId('barSettings')
                ),
              S.listItem()
                .title('Menu Items')
                .schemaType('barMenuItem')
                .child(
                  S.documentList()
                    .title('Menu Items')
                    .filter('_type == "barMenuItem"')
                    .defaultOrdering([{field: 'category', direction: 'asc'}, {field: 'sortOrder', direction: 'asc'}])
                ),
            ])
        ),

      S.divider(),

      // ── ABOUT (singleton) ────────────────────────────
      S.listItem()
        .title('About Wonder Cabinet')
        .child(
          S.document()
            .schemaType('aboutSection')
            .documentId('aboutSection')
        ),

      // ── CONTRIBUTE (singleton) ───────────────────────
      S.listItem()
        .title('Contribute page')
        .child(
          S.document()
            .schemaType('contributePage')
            .documentId('contributePage')
        ),

      // ── LINKS PAGE (singleton) ───────────────────────
      S.listItem()
        .title('Links page (Instagram)')
        .child(
          S.document()
            .schemaType('linksPage')
            .documentId('linksPage')
        ),

      // ── SETTINGS (singleton) ─────────────────────────
      S.listItem()
        .title('Site Settings')
        .child(
          S.document()
            .schemaType('siteSettings')
            .documentId('siteSettings')
        ),

      S.listItem()
        .title('Digest Color History')
        .child(
          S.document()
            .schemaType('digestColorHistory')
            .documentId('digestColorHistory')
        ),
    ])
