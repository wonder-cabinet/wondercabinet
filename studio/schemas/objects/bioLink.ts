import {defineType, defineField} from 'sanity'

// One button on the /links page (the Instagram link-in-bio page).
// Upcoming events fill that page by themselves; these are the extra
// buttons you pin above them (an open call, the Contribute page, a
// one-off announcement...).
export const bioLink = defineType({
  name: 'bioLink',
  title: 'Link',
  type: 'object',
  fields: [
    defineField({name: 'label', title: 'Button text', type: 'localeString', validation: (r) => r.required()}),
    defineField({
      name: 'url',
      title: 'Link',
      description: 'A full address (https://...) or a page of this site (/contribute).',
      type: 'url',
      validation: (r) => r.required().uri({allowRelative: true, scheme: ['http', 'https', 'mailto']}),
    }),
    defineField({
      name: 'highlight',
      title: 'Highlight',
      description: 'Shows the button in yellow so it stands out.',
      type: 'boolean',
      initialValue: false,
    }),
    defineField({
      name: 'showFrom',
      title: 'Show from',
      description: 'Optional. Leave empty to show it straight away.',
      type: 'date',
    }),
    defineField({
      name: 'showUntil',
      title: 'Show until',
      description: 'Optional. The button hides itself after this day.',
      type: 'date',
    }),
  ],
  preview: {
    select: {title: 'label.en', subtitle: 'url', until: 'showUntil'},
    prepare: ({title, subtitle, until}) => ({
      title: title || '(no text)',
      subtitle: until ? `${subtitle || ''} · until ${until}` : subtitle,
    }),
  },
})
