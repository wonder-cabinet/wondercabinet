import {defineType, defineField} from 'sanity'

// One entry = one booking link: wondercabinet.space/reserve/<link name>/<MMYYYY of the first night>.
// The website reads the texts from here; the booking database reads nights and seats from here.
// Only PUBLISHED entries are used.
const text = (name: string, title: string, group: string, type = 'localeString', description?: string) =>
  defineField({name, title, type, group, description})

const options = (name: string, title: string, description: string) =>
  defineField({name, title, description, type: 'array', group: 'form', of: [{type: 'localeString'}]})

// [key, label shown in Studio] — leave empty to use the website's built-in wording.
const WORDING: [string, string][] = [
  ['reserve', 'Button: Reserve a table'], ['menuHeading', 'Heading: menu'], ['aboutHeading', 'Heading: about'],
  ['qNight', 'Question: which night'], ['qGuests', 'Question: who is coming'], ['qTime', 'Question: arrival time'],
  ['qDiet', 'Question: allergies and diets'], ['qExtra', 'Question: anything else'], ['qDetails', 'Question: contact details'],
  ['qReview', 'Heading: review'], ['confirm', 'Button: confirm'], ['continue', 'Button: continue'],
  ['adults', 'Adults'], ['adultsHint', 'Adults: age note'], ['children', 'Children'], ['childrenHint', 'Children: age note'],
  ['forChildren', 'For the children'], ['dietHint', 'Allergies: hint'], ['dietNote', 'Tell the kitchen more'],
  ['optional', 'Optional'], ['note', 'A note for us'], ['name', 'Full name'], ['phone', 'Phone'], ['email', 'Email'],
  ['privacy', 'Privacy line'], ['closed', 'Message when reservations are closed'],
]

export const reservationPage = defineType({
  name: 'reservationPage',
  title: 'Reservation page',
  type: 'document',
  groups: [
    {name: 'main', title: 'Page', default: true},
    {name: 'nights', title: 'Nights & seats'},
    {name: 'menu', title: 'Menu & about'},
    {name: 'form', title: 'Form'},
  ],
  preview: {
    select: {title: 'title.en', slug: 'slug.current', open: 'open'},
    prepare: ({title, slug, open}) => ({title: title || '(Untitled)', subtitle: `${open ? 'Open' : 'Closed'} · /reserve/${slug || ''}`}),
  },
  fields: [
    defineField({name: 'title', title: 'Title', type: 'localeString', group: 'main', validation: (r) => r.required()}),
    defineField({
      name: 'slug', title: 'Link name', type: 'slug', group: 'main', options: {source: 'title.en', maxLength: 60},
      description: 'The link is /reserve/<link name>/<month and year of the first night>, e.g. /reserve/spectre/122026. Do not change it after sharing.',
      validation: (r) => r.required().custom((v) => !v?.current || /^[a-z0-9-]+$/.test(v.current) || 'Small English letters, numbers and dashes only'),
    }),
    defineField({name: 'open', title: 'Reservations open', type: 'boolean', group: 'main', initialValue: true}),
    text('headline', 'Headline (dates and place)', 'main', 'localeText'),
    text('intro', 'Introduction', 'main', 'localeText', 'Leave an empty line between paragraphs.'),
    defineField({name: 'contactEmail', title: 'Contact email', type: 'string', group: 'main', initialValue: 'office@wondercabinet.space'}),
    defineField({name: 'contactWhatsapp', title: 'Contact WhatsApp', type: 'string', group: 'main', initialValue: '+970 569 475 909'}),
    defineField({name: 'events', title: 'Related events', type: 'array', group: 'main', of: [{type: 'reference', to: [{type: 'event'}, {type: 'residency'}]}]}),
    defineField({
      name: 'nights', title: 'Nights', type: 'array', group: 'nights', validation: (r) => r.required().min(1),
      of: [{
        type: 'object', name: 'night',
        fields: [
          defineField({name: 'date', title: 'Date', type: 'date', validation: (r) => r.required()}),
          defineField({name: 'firstHour', title: 'First arrival slot starts (24h)', type: 'number', initialValue: 18, validation: (r) => r.required().integer().min(0).max(23)}),
          defineField({name: 'lastHour', title: 'Last arrival slot starts (24h)', type: 'number', initialValue: 21, validation: (r) => r.required().integer().min(0).max(23)}),
          defineField({name: 'seats', title: 'Seats per hourly slot', type: 'number', initialValue: 10, validation: (r) => r.required().integer().min(0).max(500)}),
        ],
        preview: {select: {title: 'date', a: 'firstHour', b: 'lastHour', s: 'seats'}, prepare: ({title, a, b, s}) => ({title, subtitle: `${a}:00–${b + 1}:00 · ${s} seats per hour`})},
      }],
    }),
    defineField({name: 'maxParty', title: 'Largest group that can book', type: 'number', group: 'nights', initialValue: 6, validation: (r) => r.integer().min(1).max(20)}),
    defineField({
      name: 'menu', title: 'Menu', type: 'array', group: 'menu',
      of: [{type: 'object', name: 'dish', fields: [
        defineField({name: 'name', title: 'Dish', type: 'localeString'}),
        defineField({name: 'description', title: 'Description', type: 'localeText', description: 'One or two sentences about the dish.'}),
        defineField({name: 'note', title: 'Flavours', type: 'localeString', description: 'e.g. creamy / spicy / herbal'}),
      ], preview: {select: {title: 'name.en', subtitle: 'note.en'}}}],
    }),
    text('about', 'About text', 'menu', 'localeText', 'Leave an empty line between paragraphs.'),
    text('closingLine', 'Closing line', 'menu'),
    options('childOptions', 'Choices for children', 'Empty = High chair, Stroller space, Child portion'),
    options('dietOptions', 'Allergy and diet choices', 'Empty = the standard list'),
    options('extraOptions', '“Anything else” choices', 'Empty = Birthday, Anniversary, Wheelchair access, Running late'),
    text('doneTitle', 'Confirmation title', 'form'),
    text('doneText', 'Confirmation text', 'form', 'localeText'),
    defineField({name: 'wording', title: 'Other wording', type: 'object', group: 'form', options: {collapsible: true, collapsed: true},
      fields: WORDING.map(([name, title]) => defineField({name, title, type: 'localeString'}))}),
  ],
})
